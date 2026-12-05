import type { Language } from '../shared/types.js';

export interface I18nStrings {
  appTitle: string;
  statsTitle: string;
  pause: string;
  resume: string;
  refresh: string;
  settings: string;
  sessionLabel: string;
  copied: string;
  noSessions: string;
  noSessionsInRange: string;
  contextWindow: string;
  model: string;
  provider: string;
  lastActive: string;
  userCount: string;
  assistantCount: string;
  totalTokens: string;
  estimatedCost: string;
  configuredPricing: string;
  defaultPricing: string;
  inputTokens: string;
  outputTokens: string;
  cacheHit: string;
  reasoningTokens: string;
  rawMessages: string;
  loadingDetail: string;
  thinkingLabel: string;
  toolCallsLabel: string;
  contentLabel: string;
  rangeToday: string;
  range7d: string;
  range30d: string;
  rangeAll: string;
  totalSessions: string;
  modelBreakdown: string;
  sessionsList: string;
  backToStats: string;
  settingsTitle: string;
  customModelsHint: string;
  addModelRule: string;
  patternPlaceholder: string;
  contextLimitLabel: string;
  inputPriceLabel: string;
  outputPriceLabel: string;
  cachePriceLabel: string;
  saveSettings: string;
  cancel: string;
  deleteRule: string;
  totalMessages: string;
  usagePercent: string;
  cacheReadLabel: string;
  userMessagesLabel: string;
  assistantMessagesLabel: string;
  totalCostLabel: string;
  createdSessionLabel: string;
  lastActiveLabel: string;
  noteConfiguredEst: string;
  pricingFallbackNote: string;
  showAllSteps: string;
  sessionUnit: string;
  turnUnit: string;
  allModelsTab: string;
  exportFailed: string;
  exportCopied: string;
  exportSaved: string;
  loading: string;
  saveFailed: string;
  loadFailed: string;
  copyFailed: string;
  clickToCopy: string;
  emptyContent: string;
  patternColumnLabel: string;
  refreshIntervalLabel: string;
  refreshIntervalHint: string;
  invalidSettingsInput: string;
  languageLabel: string;
  detailLoadFailed: string;
  durationLabel: string;
  totalCacheRateLabel: string;
  noteOrchestratorTotal: string;
}

const VI: I18nStrings = {
  appTitle: 'Ngữ cảnh',
  statsTitle: 'Thống kê Token',
  pause: 'Tạm dừng',
  resume: 'Tiếp tục',
  refresh: 'Làm mới',
  settings: 'Cấu hình giá & giới hạn',
  sessionLabel: 'Phiên',
  copied: 'Đã sao chép',
  noSessions: 'Chưa tìm thấy phiên hội thoại nào trong ~/.gemini/antigravity/brain/.',
  noSessionsInRange: 'Không có phiên nào trong khoảng thời gian này.',
  contextWindow: 'Giới hạn ngữ cảnh',
  model: 'Mô hình',
  provider: 'Nhà cung cấp',
  lastActive: 'Hoạt động cuối',
  userCount: 'Người dùng',
  assistantCount: 'Trợ lý',
  totalTokens: 'Tổng token',
  estimatedCost: 'Tổng chi phí (ước tính)',
  configuredPricing: 'theo bảng giá cấu hình',
  defaultPricing: 'giá mặc định',
  inputTokens: 'Token đầu vào',
  outputTokens: 'Token đầu ra',
  cacheHit: 'Cache hit',
  reasoningTokens: 'Token lý luận (ước lượng)',
  rawMessages: 'Tin nhắn thô',
  loadingDetail: 'Đang tải chi tiết...',
  thinkingLabel: 'Suy nghĩ (Thinking)',
  toolCallsLabel: 'Lượt gọi Tool',
  contentLabel: 'Nội dung',
  rangeToday: 'Hôm nay',
  range7d: '7 ngày',
  range30d: '30 ngày',
  rangeAll: 'Tất cả',
  totalSessions: 'Số phiên',
  modelBreakdown: 'Phân bổ theo Model',
  sessionsList: 'Danh sách phiên',
  backToStats: '← Quay lại thống kê',
  settingsTitle: 'Cài đặt bảng giá & giới hạn ngữ cảnh',
  customModelsHint: 'Khớp theo chuỗi con trong tên model (VD: gemini-4-neon, claude-sonnet-5-5). Đơn giá tính theo USD / 1M token.',
  addModelRule: '+ Thêm quy tắc',
  patternPlaceholder: 'VD: gemini-4-neon',
  contextLimitLabel: 'Giới hạn ngữ cảnh',
  inputPriceLabel: 'Giá Input ($/1M)',
  outputPriceLabel: 'Giá Output ($/1M)',
  cachePriceLabel: 'Giá Cache đọc ($/1M)',
  saveSettings: 'Lưu cài đặt',
  cancel: 'Hủy',
  deleteRule: 'Xóa',
  totalMessages: 'Tin nhắn',
  usagePercent: 'Mức sử dụng',
  cacheReadLabel: 'Token bộ đệm (đọc)',
  userMessagesLabel: 'Tin nhắn của người dùng',
  assistantMessagesLabel: 'Tin nhắn trợ lý',
  totalCostLabel: 'Tổng chi phí',
  createdSessionLabel: 'Đã tạo phiên',
  lastActiveLabel: 'Hoạt động cuối cùng',
  noteConfiguredEst: '* Giới hạn ngữ cảnh & chi phí tính theo cấu hình; token lý luận ước lượng từ thinking.',
  pricingFallbackNote: '⚠ Chưa có bảng giá cho model này: chi phí & giới hạn ngữ cảnh đang dùng giá mặc định. Thêm quy tắc trong Cấu hình giá & giới hạn.',
  showAllSteps: 'Hiện tool/hệ thống',
  sessionUnit: 'phiên',
  turnUnit: 'lượt',
  allModelsTab: 'Tất cả',
  exportFailed: 'Xuất thất bại',
  exportCopied: 'Đã sao chép nội dung xuất',
  exportSaved: 'Đã kích hoạt tải file (nếu bị chặn, dùng ⧉)',
  loading: 'Đang tải...',
  saveFailed: 'Lưu cài đặt thất bại. Vui lòng thử lại.',
  loadFailed: 'Không thể tải dữ liệu phiên. Hãy thử làm mới.',
  copyFailed: 'Sao chép thất bại',
  clickToCopy: 'Nhấn để sao chép',
  emptyContent: '(trống)',
  patternColumnLabel: 'Mẫu tên',
  refreshIntervalLabel: 'Chu kỳ làm mới (giây)',
  refreshIntervalHint: 'Từ 1 đến 3600 giây (mặc định 3s)',
  invalidSettingsInput:
    'Giá trị cài đặt không hợp lệ (chu kỳ 1–3600s, giới hạn ngữ cảnh > 0, giá >= 0).',
  languageLabel: 'Ngôn ngữ',
  detailLoadFailed: 'Không thể tải đầy đủ nội dung (đang hiển thị bản tóm tắt).',
  durationLabel: 'Thời gian chạy',
  totalCacheRateLabel: 'Tỷ lệ cache tổng',
  noteOrchestratorTotal:
    '* Chi phí tính theo cấu hình; tỷ lệ cache tính từ tổng cache đọc trên tổng input + cache.',
};

const EN: I18nStrings = {
  appTitle: 'Context',
  statsTitle: 'Token Statistics',
  pause: 'Pause',
  resume: 'Resume',
  refresh: 'Refresh',
  settings: 'Pricing & Limits',
  sessionLabel: 'Session',
  copied: 'Copied',
  noSessions: 'No Antigravity transcript sessions found in ~/.gemini/antigravity/brain/.',
  noSessionsInRange: 'No sessions in this time range.',
  contextWindow: 'Context Window',
  model: 'Model',
  provider: 'Provider',
  lastActive: 'Last Active',
  userCount: 'User',
  assistantCount: 'Assistant',
  totalTokens: 'Total Tokens',
  estimatedCost: 'Estimated Cost',
  configuredPricing: 'configured pricing',
  defaultPricing: 'default pricing',
  inputTokens: 'Input Tokens',
  outputTokens: 'Output Tokens',
  cacheHit: 'Cache hit',
  reasoningTokens: 'Reasoning Tokens (est.)',
  rawMessages: 'Raw Messages',
  loadingDetail: 'Loading full message...',
  thinkingLabel: 'Thinking',
  toolCallsLabel: 'Tool Calls',
  contentLabel: 'Content',
  rangeToday: 'Today',
  range7d: '7 days',
  range30d: '30 days',
  rangeAll: 'All time',
  totalSessions: 'Sessions',
  modelBreakdown: 'Model Distribution',
  sessionsList: 'Sessions',
  backToStats: '← Back to Statistics',
  settingsTitle: 'Model Pricing & Context Limits',
  customModelsHint: 'Matches substring of model name (e.g. gemini-4-neon, claude-sonnet-5-5). Prices in USD per 1M tokens.',
  addModelRule: '+ Add Rule',
  patternPlaceholder: 'e.g. gemini-4-neon',
  contextLimitLabel: 'Context Limit',
  inputPriceLabel: 'Input ($/1M)',
  outputPriceLabel: 'Output ($/1M)',
  cachePriceLabel: 'Cache Read ($/1M)',
  saveSettings: 'Save Settings',
  cancel: 'Cancel',
  deleteRule: 'Delete',
  totalMessages: 'Messages',
  usagePercent: 'Usage',
  cacheReadLabel: 'Cache Tokens (read)',
  userMessagesLabel: 'User Messages',
  assistantMessagesLabel: 'Assistant Messages',
  totalCostLabel: 'Total Cost',
  createdSessionLabel: 'Created',
  lastActiveLabel: 'Last Active',
  noteConfiguredEst: '* Context limit & cost use configured rules; reasoning tokens estimated from thinking.',
  pricingFallbackNote: '⚠ No pricing rule for this model: cost & context limit use default values. Add a rule in Pricing & Limits.',
  showAllSteps: 'Show tool/system',
  sessionUnit: 'sessions',
  turnUnit: 'turns',
  allModelsTab: 'All',
  exportFailed: 'Export failed',
  exportCopied: 'Export copied to clipboard',
  exportSaved: 'Download triggered (use ⧉ if blocked)',
  loading: 'Loading...',
  saveFailed: 'Failed to save settings. Please try again.',
  loadFailed: 'Failed to load session data. Try refreshing.',
  copyFailed: 'Copy failed',
  clickToCopy: 'Click to copy',
  emptyContent: '(empty)',
  patternColumnLabel: 'Pattern',
  refreshIntervalLabel: 'Refresh interval (seconds)',
  refreshIntervalHint: '1 to 3600 seconds (default 3s)',
  invalidSettingsInput:
    'Invalid settings input (interval 1–3600s, context limit > 0, prices >= 0).',
  languageLabel: 'Language',
  detailLoadFailed: 'Could not load full message (showing preview).',
  durationLabel: 'Duration',
  totalCacheRateLabel: 'Total Cache Rate',
  noteOrchestratorTotal:
    '* Cost uses configured rules; cache rate is computed from total cache read over total input + cache.',
};

export function t(lang: Language): I18nStrings {
  return lang === 'en' ? EN : VI;
}
