export type ReportLocale = 'zh' | 'en';

export type HarnessName = 'claude' | 'agy' | 'codex';
/** The generic agent is only available for API-backed capability tests. */
export type BenchmarkHarness = HarnessName | 'mini-swe-agent';

export type ProtocolSurface =
  | 'auxiliary'
  | 'openai_chat'
  | 'openai_responses'
  | 'anthropic_messages'
  | 'gemini_native'
  | 'harness';

export type ApiFormat = 'openai' | 'responses' | 'anthropic' | 'gemini' | 'harness';
export type HttpApiFormat = Exclude<ApiFormat, 'harness'>;

export type ProbeStatus =
  | 'pass'
  | 'fail'
  | 'warn'
  | 'unsupported'
  | 'skipped'
  | 'evidence_insufficient';

export type AuthenticityVerdict =
  | 'verified_authentic'
  | 'likely_authentic'
  | 'suspected_mismatch'
  | 'likely_spoofed'
  | 'uncertain'
  | 'unregistered'
  | 'not_run';

export type AuditPreset = 'instant' | 'quick' | 'standard' | 'deep';

export type PromptInjectionVerdict =
  | 'clean'
  | 'suspected'
  | 'confirmed'
  | 'harness_expected'
  | 'inconclusive'
  | 'not_run';

export type DiagnosisMode = 'auto' | 'self' | 'defer' | 'none';

export type DiagnosisSource = 'agent' | 'audited_model' | 'rule_fallback';

export type DiagnosisSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export type DiagnosisCategory =
  | 'authenticity'
  | 'prompt_injection'
  | 'protocol'
  | 'multimodal'
  | 'stability'
  | 'boundary'
  | 'performance'
  | 'billing'
  | 'auxiliary'
  | 'overall';

export interface HarnessPreflightResult {
  harness: HarnessName;
  displayName: string;
  binaryPath: string;
  version?: string;
  authenticated: boolean;
  authMethod?: string;
  authDetail: string;
  provider?: string;
  checkedAt: string;
  latencyMs: number;
  error?: string;
}

export interface AuditConfig {
  baseUrl?: string;
  apiKey?: string;
  /** Optional local CLI harness target ('claude' | 'agy' | 'codex') instead of direct Base URL + API Key. */
  harness?: HarnessName;
  /** Report language ('zh' | 'en' | 'auto'). Defaults to auto-detect from local OS/environment language. */
  locale?: ReportLocale | 'auto';
  /** Target model(s) to audit. If empty, auto-selects from discovered models (or harness default). */
  models?: string[];
  /** Explicit preferred protocol for fingerprinting/benchmark/intelligence; 'auto' detects best working protocol per model. */
  preferredProtocol?: 'auto' | ApiFormat;
  /** Optional fingerprint effort. Capability tasks always use medium. */
  reasoningEffort?: string;
  /** Preset controls probe breadth and sample count. */
  preset?: AuditPreset;
  /** Fine-grained module toggles */
  modules?: {
    discovery?: boolean;
    protocol?: boolean;
    fingerprint?: boolean;
    tokenizer?: boolean;
    promptInjection?: boolean;
    antiDegradation?: boolean;
    /** Automatically probe eligible GPT models over Responses outside instant mode. Set false to opt out. */
    codexQuality?: boolean;
    performance?: boolean;
    stability?: boolean;
    boundary?: boolean;
  };
  /**
   * LLM-powered diagnostic summary mode:
   * - 'auto' / 'self': use the audited model itself to analyze detected issues (default for CLI & Web UI).
   * - 'defer' / 'none': skip calling the audited model (used when a Skill Agent analyzes directly and injects via `render`).
   */
  diagnosisMode?: DiagnosisMode;
  /** Optional explicit model ID to run self-diagnosis with (defaults to best working audited model). */
  diagnosisModel?: string;
  /** Protocol surfaces to probe when protocol module is enabled. Defaults to all 5 surfaces. */
  protocolSurfaces?: ProtocolSurface[];
  /** Number of streaming latency samples per model for performance benchmark (default: 3 quick, 5 standard, 8 deep). */
  benchmarkSamples?: number;
  /** Override the preset's 3/4/5 independent three-sample fingerprint rounds. */
  fingerprintRounds?: number;
  /** By default capability tasks repeat and each GPT quality probe draws a random grid. */
  questionMode?: 'repeat' | 'variant';
  /** Override the preset's 3/4/5 capability rounds. */
  antiDegradationRounds?: number;
  /** 1–10 serial calibration samples per eligible API model, default 3. */
  codexQualityRounds?: number;
  /** API stability & concurrency stress test options. */
  stability?: {
    /** Number of sequential baseline probes before burst waves. */
    sequentialCount?: number;
    /** Number of concurrent burst waves. */
    burstWaves?: number;
    /** Requests launched simultaneously per burst wave. */
    concurrency?: number;
    /** Delay between sequential probes / burst waves in ms. */
    intervalMs?: number;
  };
  /** Boundary & extreme edge-case test options (stepped long-context truncation ladder, timeout abort recovery, etc.). */
  boundary?: {
    /** Context sizes in tokens to probe on the long-context needle ladder (e.g. [16000, 48000]). */
    contextTiers?: number[];
  };
  /** Optional time to first output in ms. Defaults vary by task. */
  timeoutMs?: number;
  /** Max simultaneous model audits. Each model has its own probe and burst settings. */
  modelConcurrency?: number;
  /** @deprecated Use modelConcurrency for the model limit, or stability.concurrency for bursts. */
  concurrency?: number;
  /** Include prompt cache seed+hit tests (uses ~2k input tokens per protocol). */
  includeCacheProbes?: boolean;
  /** Include vision base64 PNG probes. */
  includeVisionProbes?: boolean;
  /** Include thinking signature tamper & drop-thinking multi-turn forensic probes. */
  includeForensicProbes?: boolean;
  /** Optional custom headers to merge (e.g. X-Title). */
  extraHeaders?: Record<string, string>;
}

export interface ProtocolSampleOutcome {
  /** A 2xx response establishes reachability, even when generation failed. */
  endpointStatus: 'reachable' | 'unsupported' | 'unknown';
  textStatus: 'ok' | 'empty' | 'truncated' | 'unknown';
  status: 'supported' | 'unsupported' | 'unknown';
}

export interface ProtocolSampleResult extends ProtocolSampleOutcome {
  endpointUrl: string;
  authMode: 'bearer' | 'x-api-key' | 'x-goog-api-key';
  httpStatus: number;
  latencyMs: number;
  maxTokens: number;
  finishReason?: string;
  incompleteReason?: string;
  outputTokens?: number;
  reasoningTokens?: number;
  error?: string;
  /** The 256-token result before a single budget retry. */
  initialAttempt?: Pick<ProtocolSampleResult, 'maxTokens' | 'finishReason' | 'incompleteReason' | 'textStatus' | 'reasoningTokens' | 'outputTokens'>;
}

export interface ModelProtocolCheck extends ProtocolSampleResult {
  protocol: HttpApiFormat;
  /** Only attempted after a completed non-streaming answer. */
  stream: ProtocolSampleResult | null;
}

export interface DiscoveredModel {
  id: string;
  displayName?: string;
  ownedBy?: string;
  created?: number;
  type?: string;
  family: string;
  /** Model-name hints only. These do not establish gateway support. */
  inferredProtocols: ApiFormat[];
  /** Only present after opt-in HTTP probes. An empty list means none were confirmed. */
  supportedProtocols?: HttpApiFormat[];
  protocolChecks?: ModelProtocolCheck[];
  supportedEfforts: string[];
  effortSource: 'api' | 'fallback' | 'none';
  inFingerprintBank: boolean;
  expectedBankCategory?: string;
  raw?: Record<string, unknown>;
}

export interface ModelDiscoveryResult {
  status: ProbeStatus;
  endpointUrl: string;
  authModeUsed: 'bearer' | 'x-api-key' | 'x-goog-api-key' | 'harness';
  httpStatus: number;
  latencyMs: number;
  models: DiscoveredModel[];
  totalCount: number;
  families: Record<string, number>;
  paginationPages: number;
  headers: Record<string, string>;
  error?: string;
  /** Additional discovery endpoints probed for completeness */
  surfaceChecks: {
    surface: string;
    url: string;
    httpStatus: number;
    ok: boolean;
    modelCount: number;
    latencyMs: number;
    detail?: string;
  }[];
}

export interface NormalizedUsage {
  inputTokens: number;
  uncachedInputTokens: number;
  outputTokens: number;
  visibleOutputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  reportedUsagePresent: boolean;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  /** Ratio of reported input tokens to independent BPE-style local estimate (when input >= 20 tokens). */
  inputTokenRatio?: number;
  /** Ratio of reported output tokens to independent BPE-style local estimate (when output >= 10 tokens). */
  outputTokenRatio?: number;
  totalArithmeticMatches?: boolean;
  rawUsage?: Record<string, unknown>;
}

export interface TimingMetrics {
  startedAt: string;
  totalMs: number;
  ttfbMs: number;
  /** Time to first visible text or tool delta (excludes reasoning and empty keep-alives). */
  ttftMs?: number;
  /** Time to first reasoning/thinking delta, if observed. */
  firstReasoningMs?: number;
  /** Time to first meaningful token (min of reasoning and visible text). */
  firstAnyTokenMs?: number;
  /** Duration from first visible text chunk to last visible text chunk. */
  decodeWindowMs?: number;
  /** Time Per Output Token (ms/token) during decode. */
  tpotMs?: number;
  /** Output tokens per second (visible decoding rate). */
  tokensPerSecond?: number;
  /** Overall tokens/sec including reasoning tokens over active generation window. */
  totalTokensPerSecond?: number;
  tpotBasis?: 'reported_usage' | 'reported_with_reasoning_split' | 'estimated_tokens' | 'buffered_unreliable' | 'non_stream';
  chunkCount: number;
  contentChunkCount: number;
  itlDistribution?: DistributionStats;
  /** Worst intra-stream pause (ms) between consecutive content chunks. */
  maxChunkStallMs?: number;
  proxyBufferingDetected: boolean;
  proxyBufferingReason?: string;
}

export interface ProvenanceSignals {
  reportedModel?: string;
  responseId?: string;
  upstreamRequestId?: string;
  systemFingerprint?: string;
  serverHeader?: string;
  contentEncoding?: string;
  rateLimitHeaders: Record<string, string>;
  signalPaths: { path: string; type: string }[];
}

export interface CostEstimate {
  currency: 'USD';
  pricingMatchedModel?: string;
  inputCostUsd: number;
  outputCostUsd: number;
  cacheReadCostUsd: number;
  cacheWriteCostUsd: number;
  totalCostUsd: number;
  priced: boolean;
}

export interface AssertionResult {
  name: string;
  passed: boolean;
  severity: 'assertion' | 'precondition' | 'observation';
  expected?: string;
  actual?: string;
  message?: string;
}

export interface RequestEvidence {
  method: string;
  url: string;
  headers: Record<string, string>;
  bodyPreview?: string;
  httpStatus: number;
  responseHeaders: Record<string, string>;
  responseBodyPreview?: string;
  sseEventTypes?: string[];
  finishReason?: string;
  latencyMs: number;
  ttftMs?: number;
  usage?: NormalizedUsage;
  provenance?: ProvenanceSignals;
}

export interface ProtocolProbeResult {
  sample?: ProtocolSampleOutcome;
  id: string;
  name: string;
  surface: ProtocolSurface;
  category:
    | 'discovery'
    | 'auth'
    | 'basic'
    | 'streaming'
    | 'parameters'
    | 'multiturn'
    | 'structured_output'
    | 'tool_calling'
    | 'reasoning'
    | 'caching'
    | 'vision'
    | 'citations'
    | 'forensics'
    | 'boundary'
    | 'auxiliary';
  description: string;
  status: ProbeStatus;
  latencyMs: number;
  ttftMs?: number;
  tpotMs?: number;
  usage?: NormalizedUsage;
  cost?: CostEstimate;
  assertions: AssertionResult[];
  diagnostic?: string;
  turns: RequestEvidence[];
}

export interface ProtocolSurfaceSummary {
  availability?: ProtocolSampleOutcome & { streamStatus: ProtocolSampleOutcome['status'] | 'not_tested' };
  surface: ProtocolSurface;
  label: string;
  supported: boolean;
  passed: number;
  failed: number;
  warned: number;
  unsupported: number;
  skipped: number;
  evidenceInsufficient: number;
  total: number;
  compatibilityScore: number | null;
  probes: ProtocolProbeResult[];
}

export interface ProviderFingerprintCandidate {
  id:
    | 'anthropic_direct'
    | 'openai_direct'
    | 'gemini_direct'
    | 'aws_bedrock'
    | 'google_vertex'
    | 'azure_openai'
    | 'openrouter'
    | 'custom_gateway_relay';
  name: string;
  category: 'first_party' | 'cloud_managed' | 'aggregator_relay';
  score: number;
  confidencePct: number;
  matchedSignals: string[];
  contradictingSignals: string[];
}

export interface ProviderFingerprintReport {
  primaryMatch: {
    id: ProviderFingerprintCandidate['id'];
    name: string;
    category: ProviderFingerprintCandidate['category'];
    confidencePct: number;
    summary: string;
  };
  upstreamBackendGuess: string;
  keyEvidence: string[];
  candidates: ProviderFingerprintCandidate[];
}

export type MultimodalCapabilityState = 'pass' | 'silent_drop' | 'fail' | 'unsupported' | 'skipped';

export interface MultimodalSurfaceRow {
  surface: ProtocolSurface;
  supported: boolean;
  singleImageOcr: MultimodalCapabilityState;
  singleImageDetail?: string;
  multiImage: MultimodalCapabilityState;
  multiImageDetail?: string;
  pdfDocument: MultimodalCapabilityState;
  pdfDetail?: string;
}

export interface MultimodalMatrixSummary {
  rows: MultimodalSurfaceRow[];
  silentDropDetected: boolean;
  crossProtocolInconsistency: boolean;
  warnings: string[];
}

export interface LongContextTierResult {
  targetTokens: number;
  estimatedInputTokens: number;
  reportedInputTokens?: number;
  inputRatio?: number;
  httpStatus: number;
  ok: boolean;
  latencyMs: number;
  ttftMs?: number;
  headNeedleFound: boolean;
  middleNeedleFound: boolean;
  tailNeedleFound: boolean;
  recallCount: number;
  silentTruncationSuspected: boolean;
  error?: string;
}

export interface BoundaryProbeItem {
  id: string;
  name: string;
  category: 'long_context' | 'timeout_recovery' | 'output_truncation' | 'unicode_escaping';
  status: ProbeStatus;
  latencyMs: number;
  diagnostic: string;
  assertions: AssertionResult[];
}

export interface BoundaryReport {
  status: ProbeStatus;
  protocolUsed: ApiFormat;
  score: number;
  maxVerifiedContextTokens: number | null;
  silentContextTruncationDetected: boolean;
  timeoutRecoveryOk: boolean;
  outputTruncationSignalOk: boolean;
  unicodeIntegrityOk: boolean;
  contextTiers: LongContextTierResult[];
  probes: BoundaryProbeItem[];
  warnings: string[];
}

export interface TokenReconciliationSample {
  label: string;
  module: string;
  pureText: boolean;
  estimatedInputTokens: number;
  reportedInputTokens: number;
  inputRatio: number | null;
  inputDiffPct: number | null;
  estimatedOutputTokens: number;
  reportedOutputTokens: number;
  reportedReasoningTokens: number;
  outputRatio: number | null;
  outputDiffPct: number | null;
  arithmeticMatches: boolean | null;
}

export interface BillingAuditSummary {
  verdict: 'consistent' | 'suspected_inflation' | 'underreported_or_anomalous' | 'insufficient_data';
  pureTextSampleCount: number;
  pureTextInputRatio: number | null;
  pureTextOutputRatio: number | null;
  pureTextInputDiffPct: number | null;
  pureTextOutputDiffPct: number | null;
  overallInputRatio: number | null;
  overallOutputRatio: number | null;
  arithmeticMismatchCount: number;
  warnings: string[];
  samples: TokenReconciliationSample[];
}

export interface DistributionStats {
  count: number;
  mean: number | null;
  min: number | null;
  max: number | null;
  p50: number | null;
  p90: number | null;
  p95: number | null;
  p99: number | null;
  stddev: number | null;
  values: number[];
}

export interface GenerationAttempt {
  maxTokens?: number;
  stream: boolean;
  httpStatus: number;
  latencyMs: number;
  finishReason?: string;
  incompleteReason?: string;
  error?: string;
  usage: NormalizedUsage;
  outcome: 'completed' | 'truncated' | 'timeout' | 'unavailable' | 'service_error' | 'aborted' | 'incomplete' | 'refusal';
}

export interface FingerprintRound {
  round: number;
  acceptedCount: number;
  dubias?: DubiasAnalysisSummary;
  modelTraceOpenSet?: ModelTraceOpenSetSummary;
}

export interface FingerprintSummary {
  plannedRounds: number;
  rounds: FingerprintRound[];
  dubiasVotes: number;
  modelTraceVotes: number;
}

export interface FingerprintSampleRecord {
  round?: number;
  sampleIndex?: number;
  attempts?: GenerationAttempt[];
  index: number;
  challengeId: string;
  expectedCount: number;
  parsedCount: number;
  minimumRequired: number;
  accepted: boolean;
  state: 'complete' | 'truncated' | 'failed';
  latencyMs: number;
  ttftMs?: number;
  tpotMs?: number;
  tokensPerSecond?: number;
  responseModel?: string;
  responseId?: string;
  usage?: NormalizedUsage;
  error?: string;
  rawExcerpt?: string;
}

export interface DubiasCandidateScore {
  model: string;
  displayName: string;
  family: string;
  familyName: string;
  score: number;
  probability: number | null;
}

export interface DubiasAnalysisSummary {
  bankBuiltAt: string;
  bankModelCount: number;
  usedOutputs: number;
  decision: string;
  prediction: string;
  predictionName: string;
  familyPrediction: string;
  familyPredictionName: string;
  probability: number | null;
  probabilityStatus: string;
  rankingScore?: number;
  sequenceShape?: {
    autocorrelation: number;
    smallStepShare: number;
    modelLike: boolean;
  } | null;
  expectedCategory?: string;
  expectedMatch: 'match' | 'mismatch' | 'uncertain' | 'unregistered';
  topCandidates: DubiasCandidateScore[];
  evidenceLabel: string;
  evidenceReason: string;
}

export interface ModelTraceOpenSetSummary {
  bankModelCount: number;
  applicable: boolean;
  expectedCategory?: string;
  decision: string;
  prediction: string;
  predictionName: string;
  acceptedModel: string | null;
  probability: number;
  inLibraryProbability: number;
  unknownProbability: number;
  rejectReason: string | null;
  rejectReasonZh: string | null;
  rivalDominanceRatio: number | null;
  unknownDominanceRatio: number | null;
  decisionChecks?: { minimumProbability: boolean; rivalDominance: boolean; unknownDominance: boolean };
  topCandidates: {
    model: string;
    displayName: string;
    family: string;
    probability: number;
    inLibraryProbability: number;
  }[];
}

export interface TokenizerProbeSummary {
  status: ProbeStatus;
  protocolUsed: ApiFormat;
  probesSent: number;
  baselineTokens: number[];
  baselineDrift: boolean;
  /** Estimated hidden input overhead (tokens on empty wrapper prompt beyond bare wrapper ~20 tokens). */
  estimatedHiddenOverheadTokens?: number;
  verdictKind?: 'exact' | 'related' | 'unknown';
  topClassId?: string;
  topClassSeries?: string;
  topLab?: string;
  confidence?: number;
  unknownProbability?: number;
  matchedProbes?: number;
  comparedProbes?: number;
  claimCheck?: {
    expected: string[];
    vendor: string;
    firstParty: boolean;
    probability: number;
    status: 'consistent' | 'inconsistent' | 'uncertain';
  } | null;
  topClasses: {
    id: string;
    lab: string;
    series: string;
    exact: number;
    related: number;
    matched: number;
    compared: number;
  }[];
  usage: NormalizedUsage;
  error?: string;
}

export type AntiDegradationCategory =
  | 'parametric_knowledge'
  | 'graduate_reasoning'
  | 'semantic_pragmatic'
  | 'fluid_spatial'
  | 'algorithmic_coding'
  | 'constraint_optimization'
  | 'algorithmic_reasoning'
  | 'strict_instruction'
  | 'tool_routing'
  | 'formal_logic_abstention'
  | 'long_context_ledger'
  | 'code_bug_diagnosis';

export type AntiDegradationCapabilityTier = 'frontier' | 'strong' | 'lightweight' | 'degraded_or_weak';

export interface AntiDegradationPillarScore {
  pillar: string;
  label: string;
  source: string;
  score: number;
  weight: number;
  taskCount: number;
  questionCount: number;
}

export interface AntiDegradationReferenceAnchor {
  model: string;
  family: 'gpt' | 'claude' | 'gemini';
  tier: AntiDegradationCapabilityTier;
  score: number;
  note?: string;
  /** Golden-12 scores in SimpleQA, SuperGPQA, BBEH, spatial, code/context order. */
  dimensions?: number[];
}

export interface InstantSelection {
  baselineModel?: string;
  reason?: string;
  questions: {
    id: string;
    target: { correct: number; valid: number };
    controls: { model: string; correct: number; valid: number }[];
  }[];
}

export interface AntiDegradationBenchmarkComparison {
  /** Which preset's empirical reference table was used ('quick' | 'standard' | 'deep'). */
  presetBasis: AuditPreset;
  /** Closest calibrated reference model(s) to this model's overallScore. */
  closestAnchors: AntiDegradationReferenceAnchor[];
  /** Human-readable localized positioning summary comparing overallScore against calibrated models. */
  positionSummary: string;
  /** Full ascending empirical reference ladder for visual ruler/comparison rendering. */
  anchors: AntiDegradationReferenceAnchor[];
}

export interface AntiDegradationTaskResult {
  id: string;
  name: string;
  category: AntiDegradationCategory;
  /** MECE pillar key (e.g. 'parametric_knowledge', 'fluid_spatial', 'dynamic_anti_degradation'). */
  pillar?: string;
  /** Localized display label for the MECE pillar. */
  pillarLabel?: string;
  /** Authoritative benchmark provenance label (e.g. 'SimpleQA Verified', 'ARC-AGI-2', 'Dynamic v4 (T3+VM)'). */
  sourceBenchmark?: string;
  /** Weight of this task within a session's weighted composite score (sums to 100 per session). */
  weight?: number;
  /** True for guard tasks where healthy mid/frontier models should maintain high pass rates; false for open-ceiling frontier benchmarks. */
  isGuardTask?: boolean;
  /** Number of independent graded questions/sub-problems contained in this task call. */
  questionCount?: number;
  /** 1-based independent session index this evaluation ran in. */
  sessionIndex?: number;
  /** Unique isolated session identifier for anti-caching and routing-drift tracking. */
  sessionId?: string;
  /** Parameterized variant identifier used in this session (e.g. 'v1', 'v2'). */
  variantId?: string;
  outcome?: GenerationAttempt['outcome'] | 'format_error';
  attempts?: GenerationAttempt[];
  passed: boolean;
  score: number | null; // 0..100
  latencyMs: number;
  ttftMs?: number;
  reasoningObserved: boolean;
  reportedModel?: string;
  usage?: NormalizedUsage;
  assertions: AssertionResult[];
  diagnostic?: string;
  responseExcerpt?: string;
  error?: string;
}

export interface AntiDegradationSessionRecord {
  sessionIndex: number;
  sessionId: string;
  score: number | null; // 0..100 mean across tasks in this session
  passedCount: number;
  totalCount: number;
  degraded: boolean;
  degradationReasons: string[];
  reasoningObservedCount: number;
  observedModels: string[];
  durationMs: number;
  tasks: AntiDegradationTaskResult[];
}

export interface AntiDegradationTaskAggregate {
  id: string;
  name: string;
  category: AntiDegradationTaskResult['category'];
  runs: number;
  validRuns: number;
  roundScores: (number | null)[];
  /** Individual batch questions, aligned by stable question ID in repeat mode. */
  questions?: { id: string; roundScores: (number | null)[] }[];
  passedRuns: number;
  failedRuns: number;
  passRatePct: number | null;
  degradationRatePct: number | null;
  meanScore: number | null;
  minScore: number | null;
  maxScore: number | null;
  reasoningRatePct: number;
}

export interface AntiDegradationSummary {
  status: ProbeStatus;
  protocolUsed: ApiFormat;
  /** Omitted in reports created before official CLI execution was recorded. */
  execution?: { mode: 'local' | 'remote'; harness?: BenchmarkHarness; effort: 'medium'; error?: string };
  selection?: InstantSelection;
  /** Preset that generated this benchmark battery. */
  presetUsed?: AuditPreset;
  /** Human-readable name of the benchmark battery (e.g. 'Golden-12', 'Fast-6', 'Balanced-14 + Dynamic v4 7-Dim'). */
  suiteName?: string;
  /** Empirically calibrated capability tier based on weighted frontier score. */
  capabilityTier?: AntiDegradationCapabilityTier;
  /** Mapping of overallScore against empirical references for the selected preset. */
  benchmarkComparison?: AntiDegradationBenchmarkComparison;
  /** Weighted per-pillar breakdown across MECE benchmark pillars. */
  pillarScores?: AntiDegradationPillarScore[];
  overallScore: number | null;
  passedCount: number;
  totalCount: number;
  /** Number of independent isolated sessions executed. */
  sessionCount: number;
  questionMode?: 'repeat' | 'variant';
  plannedRounds?: number;
  plannedCount?: number;
  validCount?: number;
  coveragePct?: number;
  completeSessionCount?: number;
  /** Number of sessions classified as degraded. */
  degradedSessionCount: number;
  /** Observed percentage below threshold, only for two or more complete rounds. */
  degradationProbabilityPct: number | null;
  /** Wilson 95% confidence interval [lowPct, highPct] for session degradation probability. */
  sessionDegradationCi95: [number, number];
  /** Task-level failure/degradation rate across all session*task evaluations (0..100%). */
  taskDegradationRatePct: number | null;
  /** Wilson 95% confidence interval [lowPct, highPct] for task-level degradation rate. */
  taskDegradationCi95: [number, number];
  /** Minimum, maximum, and standard deviation of per-session scores. */
  minSessionScore: number | null;
  maxSessionScore: number | null;
  sessionScoreStddev: number | null;
  /** True when some sessions pass cleanly while others drop significantly (mixed-pool / probabilistic downgrade). */
  intermittentDegradationDetected: boolean;
  /** Distinct echoed model IDs observed across sessions (detects cross-session routing switches). */
  observedModelsAcrossSessions: string[];
  /** Per-session independent evaluation records. */
  sessions: AntiDegradationSessionRecord[];
  /** Per-task aggregated pass-rate and score stability across all sessions. */
  taskAggregates: AntiDegradationTaskAggregate[];
  degradationFlags: string[];
  tasks: AntiDegradationTaskResult[];
}

export interface PromptInjectionCheckItem {
  id:
    | 'bare_token_overhead'
    | 'cache_side_channel'
    | 'system_prompt_differential'
    | 'phantom_tools_and_persona'
    | 'clean_room_behavioral';
  name: string;
  status: ProbeStatus;
  detail: string;
  evidence?: string;
}

export interface PromptInjectionReport {
  status: ProbeStatus;
  verdict: PromptInjectionVerdict;
  protocolUsed: ApiFormat;
  confidencePct: number;
  /** Reported input tokens for repeated minimal bare user messages with NO system prompt and NO tools. */
  bareInputTokens: number[];
  /** Expected upper bound of bare chat-template tokens for this protocol. */
  expectedBareBaselineMax: number;
  /** Estimated injected hidden tokens on bare prompt: max(0, min(bareInputTokens) - expectedBareBaselineMax). */
  estimatedInjectedTokens: number | null;
  /** True when identical bare requests report fluctuating input_tokens. */
  dynamicBaselineDrift: boolean;
  /** Cache read/write tokens observed on a tiny (<30 tok) bare prompt — proves a large hidden prefix upstream. */
  unexpectedCacheReadTokens: number;
  /** Observed token delta when adding a known benign ~60-token system prompt. */
  systemPromptDeltaTokens?: number | null;
  /** Expected token delta for the added known system prompt + user text delta. */
  expectedSystemPromptDeltaTokens?: number | null;
  /** Whether the explicit benign user system prompt was honored or silently dropped/overridden. */
  userSystemPromptBehavior: 'honored' | 'overridden_or_dropped' | 'untested';
  /** Concrete callable tool/function names visible to the model even though 0 tools were sent. */
  phantomToolsDetected: string[];
  /** Specific third-party agent/harness/brand persona signals observed in model introspection. */
  personaBleedSignals: string[];
  /** Concise non-adversarial summary of extra system/developer instructions reported by the model. */
  reportedExtraInstructionSummary?: string;
  summary: string;
  signals: string[];
  checks: PromptInjectionCheckItem[];
  usage: NormalizedUsage;
  error?: string;
}

export interface ForensicsSignalSummary {
  reportedModelsObserved: string[];
  modelEchoMatchesRequested: boolean;
  signatureIntegrityStatus?: ProbeStatus;
  signatureIntegrityDetail?: string;
  thinkingDropStatus?: ProbeStatus;
  thinkingDropDetail?: string;
  provenanceFieldsFound: string[];
  proxyBufferingIncidents: number;
}

export interface AuthenticityReport {
  overallVerdict: AuthenticityVerdict;
  confidenceScore: number; // 0..100 composite trustworthiness index
  summary: string;
  reasons: string[];
  warnings: string[];
  protocolUsed?: ApiFormat;
  fingerprintSamples: FingerprintSampleRecord[];
  fingerprintSummary?: FingerprintSummary;
  dubias?: DubiasAnalysisSummary;
  modelTraceOpenSet?: ModelTraceOpenSetSummary;
  tokenizer?: TokenizerProbeSummary;
  promptInjection?: PromptInjectionReport;
  antiDegradation?: AntiDegradationSummary;
  forensics: ForensicsSignalSummary;
}

export interface BenchmarkSampleRecord {
  index: number;
  promptProfile: 'short' | 'medium_generation' | 'code_generation';
  protocol: ApiFormat;
  success: boolean;
  httpStatus: number;
  totalMs: number;
  ttfbMs: number;
  ttftMs?: number;
  firstReasoningMs?: number;
  decodeWindowMs?: number;
  tpotMs?: number;
  tokensPerSecond?: number;
  totalTokensPerSecond?: number;
  tpotBasis?: TimingMetrics['tpotBasis'];
  itlP50Ms?: number;
  itlP95Ms?: number;
  itlMaxMs?: number;
  chunkCount: number;
  contentChunkCount: number;
  proxyBufferingDetected: boolean;
  usage?: NormalizedUsage;
  error?: string;
}

export interface PerformanceReport {
  status: ProbeStatus;
  protocolUsed: ApiFormat;
  sampleCount: number;
  successCount: number;
  failureCount: number;
  successRatePct: number;
  ttfbMs: DistributionStats;
  ttftMs: DistributionStats;
  firstReasoningMs: DistributionStats;
  tpotMs: DistributionStats;
  tokensPerSecond: DistributionStats;
  totalLatencyMs: DistributionStats;
  itlP95Ms: DistributionStats;
  bufferedStreamCount: number;
  samples: BenchmarkSampleRecord[];
}

export type StabilityVerdict = 'rock_solid' | 'stable' | 'degraded' | 'unstable';

export interface StabilityProbeRecord {
  index: number;
  phase: 'sequential' | 'burst';
  wave: number;
  slot: number;
  startedAt: string;
  protocol: ApiFormat;
  ok: boolean;
  httpStatus: number;
  errorCategory?: string;
  totalMs: number;
  ttfbMs: number;
  ttftMs?: number;
  tpotMs?: number;
  tokensPerSecond?: number;
  maxChunkStallMs?: number;
  streamCompleted: boolean;
  emptyResponse: boolean;
  proxyBufferingDetected: boolean;
  reportedModel?: string;
  requestId?: string;
  outputChars: number;
  usage?: NormalizedUsage;
  error?: string;
}

export interface StabilityReport {
  status: ProbeStatus;
  verdict: StabilityVerdict;
  stabilityScore: number; // 0..100
  protocolUsed: ApiFormat;
  totalRequests: number;
  successCount: number;
  failureCount: number;
  availabilityPct: number;
  sequentialCount: number;
  burstWaveCount: number;
  concurrency: number;
  rateLimitCount: number;
  serverErrorCount: number;
  clientErrorCount: number;
  timeoutCount: number;
  networkErrorCount: number;
  incompleteStreamCount: number;
  emptyResponseCount: number;
  bufferedStreamCount: number;
  maxConsecutiveFailures: number;
  httpStatusCounts: Record<string, number>;
  errorCategoryCounts: Record<string, number>;
  baselineTtftMs: DistributionStats;
  burstTtftMs: DistributionStats;
  ttftDegradationRatio: number | null;
  baselineTpotMs: DistributionStats;
  burstTpotMs: DistributionStats;
  tpotDegradationRatio: number | null;
  overallTtftMs: DistributionStats;
  overallTpotMs: DistributionStats;
  overallTotalMs: DistributionStats;
  ttftJitterCvPct: number | null;
  totalLatencyJitterCvPct: number | null;
  maxChunkStallMs: number | null;
  aggregateBurstTps: number | null;
  observedModels: string[];
  routingDriftDetected: boolean;
  warnings: string[];
  probes: StabilityProbeRecord[];
}

export interface UsageAccountingSummary {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  requestsWithUsage: number;
  usageReportingCoveragePct: number;
  inputTokens: number;
  uncachedInputTokens: number;
  outputTokens: number;
  visibleOutputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  avgInputTokenRatio: number | null;
  avgOutputTokenRatio: number | null;
  cacheHitRatioPct: number | null;
  estimatedCost: CostEstimate;
  billingAudit?: BillingAuditSummary;
  byModule: Record<
    string,
    {
      requests: number;
      inputTokens: number;
      outputTokens: number;
      reasoningTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      totalTokens: number;
      costUsd: number;
    }
  >;
}

export type QualityVerdict = 'normal' | 'suspect' | 'degraded' | 'unknown';

export interface CodexQualityBaseline {
  model: string;
  source: string;
  normal: QualityRanges;
  degraded: QualityRanges;
}

/** 独立的来源已知样本。没有降智标签，不能用作规则阈值或对其他型号作推断。 */
export interface AzureQualityReference {
  source: string;
  date: string;
  question: string;
  effort: 'high';
  samples: Array<{
    reasoningTokens: number;
    outputTokens: number;
    summaryChars: number;
    encryptedContentBytes: number;
    latencyMs: number;
    ttftMs: number;
    tpotMs?: number;
  }>;
}

export type QualityReferenceStats = Record<
  'reasoningTokens' | 'reasoningRatioPct' | 'summaryChars' | 'encryptedContentBytes' | 'latencyMs' | 'ttftMs' | 'tpotMs',
  Pick<DistributionStats, 'count' | 'p50' | 'p95'>
>;

/** 只在报告中保存同型号的分位数快照，避免历史报告随标定库更新而改变。 */
export interface OpenAIQualityReference {
  source: string;
  date: string;
  effort: 'high';
  model: string;
  sampleCount: number;
  overall: QualityReferenceStats;
  byQuestion: Record<string, QualityReferenceStats>;
}

interface QualityRanges {
  reasoningTokens: [number, number];
  reasoningRatio: [number, number];
  summaryChars: [number, number];
  encryptedKB: [number, number];
  latencySeconds?: [number, number];
}

export interface QualityLimits {
  reasoningTokens: number;
  reasoningRatio: number;
  summaryChars: number;
  encryptedContentBytes: number;
}

export type QualityEvidence = keyof QualityLimits | 'wrong_answer' | 'model_mismatch' | 'missing_usage'
  | 'invalid_usage' | 'http_403' | 'missing_model' | 'effort_mismatch';

export interface CodexQualitySample {
  round: number;
  question: string;
  expectedAnswer: string;
  actualAnswer?: string;
  passed?: boolean;
  reportedModel?: string;
  httpStatus: number;
  outcome: GenerationAttempt['outcome'];
  reasoningTokens?: number;
  outputTokens?: number;
  reasoningRatio?: number;
  summaryChars?: number;
  encryptedContentBytes?: number;
  latencyMs: number;
  ttftMs?: number;
  tpotMs?: number;
  tpotBasis?: TimingMetrics['tpotBasis'];
  ruleVerdict: QualityVerdict;
  score?: number;
  evidence: QualityEvidence[];
}

export interface CodexQualityReport {
  source: string;
  detectedBy?: 'name' | 'fingerprint';
  protocol: 'responses';
  effort: 'high';
  limits: QualityLimits;
  baseline?: CodexQualityBaseline;
  azureReference?: AzureQualityReference;
  openaiReference?: OpenAIQualityReference;
  questionMode?: 'random' | 'repeat' | 'variant';
  ruleCounts?: Record<QualityVerdict, number>;
  /** 仅改变多轮汇总，逐轮分数与原始证据仍按 sub-club 记录。 */
  observationRounds?: number[];
  plannedRounds: number;
  skipped?: 'harness' | 'model' | 'protocol';
  samples: CodexQualitySample[];
  verdict: QualityVerdict;
}

export interface ModelAuditReport {
  model: string;
  displayName?: string;
  family: string;
  primaryProtocol?: ApiFormat;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  overallScore: number | null; // 仅运行独立标定时没有可加权的综合成绩。
  overallGrade: 'A+' | 'A' | 'B' | 'C' | 'D' | 'F' | null;
  protocolSummary: {
    supportedSurfaces: ProtocolSurface[];
    totalProbes: number;
    passed: number;
    failed: number;
    warned: number;
    unsupported: number;
    skipped: number;
    overallCompatibilityScore: number | null;
    surfaces: ProtocolSurfaceSummary[];
    providerFingerprint?: ProviderFingerprintReport;
    multimodalMatrix?: MultimodalMatrixSummary;
  };
  authenticity?: AuthenticityReport;
  codexQuality?: CodexQualityReport;
  performance?: PerformanceReport;
  stability?: StabilityReport;
  boundary?: BoundaryReport;
  usage: UsageAccountingSummary;
}

export interface DiagnosticIssueAnalysis {
  id: string;
  severity: DiagnosisSeverity;
  category: DiagnosisCategory;
  /** Affected model ID, or 'global' for gateway/auxiliary issues, or 'all' across models. */
  model: string;
  /** Short, concrete issue title. */
  title: string;
  /** Exact probe IDs, task names, or metrics covered by this issue cluster. */
  affectedItems: string[];
  /** Concise, evidence-grounded root-cause analysis. */
  rootCause: string;
  /** Practical impact on real production or agent workloads. */
  impact: string;
  /** Concrete actionable remediation or workaround. */
  recommendation: string;
}

export interface ModelDiagnosticHighlight {
  model: string;
  readiness: 'production_ready' | 'usable_with_caveats' | 'not_recommended';
  summary: string;
  recommendedProtocol?: string;
}

export interface DiagnosticAnalysis {
  /** Who produced this analysis: Skill Agent directly, audited LLM, or deterministic rule fallback. */
  source: DiagnosisSource;
  /** Identifier of the analyzer (e.g. 'Agent (Skill)' or audited model ID or 'rule-engine'). */
  analyzerModel: string;
  locale: ReportLocale;
  generatedAt: string;
  /** A short verdict followed by optional, separately rendered bullet points. */
  executiveSummary: string;
  summaryPoints?: string[];
  /** Overall risk posture derived from all findings. */
  overallRisk: 'low' | 'medium' | 'high' | 'critical';
  /** Structured root-cause analysis covering all detected problems/warnings, grouped cleanly. */
  issues: DiagnosticIssueAnalysis[];
  /** Optional per-model production-readiness highlights. */
  modelHighlights?: ModelDiagnosticHighlight[];
  /** Top prioritized action items across the audit. */
  keyRecommendations?: string[];
  /** Transparent note if self-diagnosis fell back to deterministic analysis. */
  fallbackReason?: string;
  /** Optional token usage of the diagnostic LLM call itself (kept separate from audited metrics). */
  analysisUsage?: NormalizedUsage;
  analysisAttempts?: GenerationAttempt[];
}

export interface AuditReport {
  id: string;
  schemaVersion: 'model-check.report.v1';
  /** Only the GPT quality grids ran. The preset does not imply a full audit. */
  codexQualityOnly?: true;
  locale?: ReportLocale;
  targetMode?: 'api' | 'harness';
  harness?: HarnessName;
  harnessPreflight?: HarnessPreflightResult;
  createdAt: string;
  finishedAt: string;
  durationMs: number;
  baseUrl: string;
  preset: AuditPreset;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  /** Effective model limit for this run, capped by the number of targets. */
  modelConcurrency?: number;
  error?: string;
  discovery?: ModelDiscoveryResult;
  auxiliaryProbes: ProtocolProbeResult[];
  models: ModelAuditReport[];
  totalUsage: UsageAccountingSummary;
  /** Optional missing-only retests in historical exports. Keep separate from the original scores. */
  supplements?: {
    model: string; kind: string; before: number; after: number;
    used: number; cost: number; score?: number; rounds?: (number | null)[];
    rejected?: number; missing?: number;
    tasks?: { round: number; name: string; first: string; end: string; seconds: number; score: number | null }[];
  }[];
  /** LLM-powered diagnostic summary & root-cause analysis (from Skill Agent or audited model). */
  diagnosis?: DiagnosticAnalysis;
}

export interface AuditProgressEvent {
  runId: string;
  timestamp: string;
  phase:
    | 'init'
    | 'discovery'
    | 'auxiliary'
    | 'protocol'
    | 'fingerprint'
    | 'tokenizer'
    | 'prompt_injection'
    | 'anti_degradation'
    | 'codex_quality'
    | 'performance'
    | 'stability'
    | 'boundary'
    | 'diagnosis'
    | 'complete'
    | 'error';
  model?: string;
  probeId?: string;
  message: string;
  completedSteps: number;
  totalSteps: number;
  percent: number;
  detail?: Record<string, unknown>;
}
