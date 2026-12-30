// Scripted Pipeline. The generator in jobs.mjs binds the node, preset and static shell script.
def agentLabel = __MC_AGENT__
def preset = __MC_PRESET__
def qualityOnly = preset == 'gpt-quality'
def runner = __MC_RUNNER__
def workDir = 'mc-' + env.BUILD_NUMBER
def labels
def selected = []

stage('获取模型列表') {
  node(agentLabel) {
    dir(workDir) {
      try {
        withEnv([qualityOnly ? 'MC_ACTION=prepare-gpt' : 'MC_ACTION=prepare']) {
          int status = sh(script: runner, returnStatus: true, label: '只读查询模型目录')
          if (status != 0) {
            archiveArtifacts artifacts: 'reports/discovery-error.json', allowEmptyArchive: true
            error(qualityOnly ? '未获取可选的 GPT 模型，请检查网关目录和密钥。' : '无法获取模型列表，请检查网关地址和密钥。')
          }
        }
        labels = readFile(file: 'model-options.txt', encoding: 'UTF-8').split('\n')
        stash name: 'catalog', includes: 'model-catalog.json'
      } finally {
        deleteDir()
      }
    }
  }
}

// No executor or workspace is held while a person is choosing models.
stage('勾选待测模型') {
  def causes = currentBuild.getBuildCauses('hudson.model.Cause$UserIdCause')
  def owner = causes.size() ? causes[0].userId : null
  int count = labels.length
  int start = 0
  int attempt = 0
  boolean finished = false
  String hint = ''
  currentBuild.description = "等待选择 · 请打开 Input 勾选模型（共 " + count + " 个）"
  echo "请在 30 分钟内勾选待测模型并确认：" + env.BUILD_URL + 'input/'
  try {
    timeout(time: 30, unit: 'MINUTES') {
      while (!finished) {
        attempt++
        int end = Math.min(start + 100, count)
        def fields = []
        def keys = []
        String nextPage = '继续选择下一页（保留本页勾选）'
        String allModels = '全选目录中的 ' + count + ' 个模型（可能产生较高费用）'
        for (int i = start; i < end; i++) {
          String key = (i + 1).toString() + ' · ' + labels[i]
          keys.add(key)
          fields.add(booleanParam(name: key, defaultValue: false))
        }
        if (end < count) fields.add(booleanParam(name: nextPage, defaultValue: false))
        if (count > 1) fields.add(booleanParam(name: allModels, defaultValue: false))
        String heading = hint + '勾选需要检测的模型，可多选。共 ' + count + ' 个。'
        if (count > 100) heading += ' 本页 ' + (start + 1) + '–' + end + '，此前已选 ' + selected.size() + ' 个。'
        def answer = input(id: 'SelectModels' + attempt, message: heading,
          ok: '确认选择', cancel: '取消检测', submitter: owner, submitterParameter: 'MC_APPROVER',
          parameters: fields)
        if (answer instanceof Map && answer[allModels] == true) {
          selected = []
          for (int i = 0; i < count; i++) selected.add(i)
          finished = true
        } else {
          for (int i = start; i < end; i++) {
            if (answer instanceof Map && answer[keys[i - start]] == true) selected.add(i)
          }
          if (end < count && answer instanceof Map && answer[nextPage] == true) {
            start = end
            hint = ''
          } else if (selected.isEmpty()) {
            start = 0
            hint = '尚未勾选，请至少选择一个模型。'
          } else {
            finished = true
          }
        }
      }
    }
  } finally {
    currentBuild.description = finished ? '已选择 ' + selected.size() + ' / ' + count + ' 个模型' : '选择已取消或超时，未执行检测'
  }
}

stage('检测已选模型') {
  node(agentLabel) {
    dir(workDir) {
      try {
        unstash 'catalog'
        writeFile file: 'model-selection.txt', text: selected.join('\n'), encoding: 'UTF-8'
        withEnv(['MC_ACTION=' + preset]) {
          int status = sh(script: runner, returnStatus: true, label: 'ModelCheck · ' + preset)
          if (status == 3) unstable(qualityOnly ? '部分模型没有可用的推理用量，请检查 Responses 和报告明细。' : '部分模型没有可用的能力评分，请查看诊断报告。')
          else if (status == 4) unstable('HTML 预渲染失败，已保留简版直开页和完整下载版。')
          else if (status != 0) error('检测失败，请检查控制台和已生成的报告。')
        }
      } finally {
        archiveArtifacts artifacts: 'reports/*', allowEmptyArchive: true
        deleteDir()
      }
    }
  }
}
