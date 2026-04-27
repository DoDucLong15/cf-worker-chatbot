export type UserRole = "user" | "admin";

export type UserLimits = {
  rpm: number;
  tokensPerDay: number;
};

export type UserProfile = {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  blocked: boolean;
  limits: UserLimits;
  /** ISO date (UTC) cho reset token/ngày */
  tokensDayKey: string;
  tokensUsedToday: number;
  /** Cửa sổ phút hiện tại (epoch minute) */
  windowMinute: number;
  requestsInMinute: number;
  createdAt: string;
  updatedAt: string;
};

export type ChatDoc = {
  id: string;
  userId: string;
  title: string;
  model: string;
  createdAt: string;
  updatedAt: string;
};

export type MessageDoc = {
  id: string;
  role: "user" | "model";
  text: string;
  createdAt: string;
  tokenIn?: number;
  tokenOut?: number;
};

export type ModelConfig = {
  id: string;
  /** ID gọi Gemini API, ví dụ gemini-2.0-flash */
  apiModelId: string;
  label: string;
  description?: string;
  enabled: boolean;
  order: number;
};

export type UsageEvent = {
  id: string;
  userId: string;
  ts: string;
  tokenIn: number;
  tokenOut: number;
  model: string;
  chatId: string;
};

export type Env = {
  ASSETS: Fetcher;
  GEMINI_API_KEY: string;
  /** JSON string service account */
  FIREBASE_SERVICE_ACCOUNT_JSON: string;
  FIREBASE_PROJECT_ID: string;
  /** Email cách nhau bởi dấu phẩy — user đầu tiên khớp được promote admin khi tạo doc */
  ADMIN_BOOTSTRAP_EMAILS?: string;
  DEFAULT_RPM?: string;
  DEFAULT_TOKENS_PER_DAY?: string;
};
