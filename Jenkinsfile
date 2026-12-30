pipeline {
    agent any
    options { disableConcurrentBuilds() }
    parameters {
        string(name: 'MODELS', defaultValue: '', description: 'Comma-separated gateway model IDs')
        choice(name: 'PRESET', choices: ['quick', 'instant', 'standard', 'deep'], description: 'Evaluation depth')
    }
    stages {
        stage('Build and verify clients') {
            steps {
                sh '''
                    set -eu
                    : "${MODELS:?Supply at least one model ID}"
                    : "${MODEL_CHECK_BASE_URL:?Set the gateway URL on the Jenkins agent or job}"
                    mkdir -p "output/jenkins-$BUILD_NUMBER"
                    DOCKER_BUILDKIT=1 docker build --iidfile "output/jenkins-$BUILD_NUMBER/image-id" .
                '''
            }
        }
        stage('Audit remote API') {
            steps {
                withCredentials([string(credentialsId: 'model-check-api-key', variable: 'MODEL_CHECK_API_KEY')]) {
                    sh '''
                        set +x
                        set -eu
                        out="output/jenkins-$BUILD_NUMBER"
                        image=$(cat "$out/image-id")
                        container=$(docker create -e MODEL_CHECK_BASE_URL -e MODEL_CHECK_API_KEY "$image" \
                            check --model="$MODELS" --preset="$PRESET" --lang zh --no-save \
                            --out-json audit.json --out-html audit.html --out-digest digest.json)
                        trap 'docker rm -f "$container" >/dev/null' EXIT
                        status=0
                        docker start -a "$container" || status=$?
                        docker cp "$container:/output/reports" "$out/reports"
                        test "$status" -eq 0
                        test -s "$out/reports/audit.pdf"
                        docker run --rm --network=none -i --entrypoint node "$image" -e '
                            const report = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
                            if (!report.models.length || report.models.some(m =>
                                m.authenticity?.antiDegradation?.overallScore == null &&
                                m.authenticity?.antiDegradation?.status !== "skipped")) {
                                console.error("Missing capability score. Check the archived report for CLI or endpoint errors.");
                                process.exit(1);
                            }
                        ' < "$out/reports/audit.json"
                    '''
                }
            }
        }
    }
    post {
        always {
            archiveArtifacts artifacts: "output/jenkins-${env.BUILD_NUMBER}/reports/*", allowEmptyArchive: true
        }
    }
}
