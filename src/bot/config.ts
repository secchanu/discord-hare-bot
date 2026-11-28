/**
 * Bot の設定
 * 環境変数から読み込み、index.ts で検証してから createBot に渡す
 */

interface BotConfig {
	botToken: string;
	guildId: string;
	readyChannelId: string;
	wantedChannelId: string;
	ignoreRoleIds: string[];
	// 専用チャットを常に見られるロール
	viewerRoleIds: string[];
	// ゲームの質問に答える機能の設定
	// Claude API のキーがあるときだけ使う
	assistant?: AssistantConfig;
}

interface AssistantConfig {
	anthropicApiKey: string;
	model: string;
	// サーバー固有の情報を答えに使うための MCP サーバーの URL
	// あるときだけ Claude に渡す
	mcpUrl?: string;
}

// 質問に答えるモデルの既定値
const DEFAULT_ASSISTANT_MODEL = "claude-opus-5-5";

/**
 * ロールを並べる環境変数からロールIDを取り出す
 * 形式は "id:説明,id:説明,..." で、説明は人が読むためのものなので読み捨てる
 */
function parseRoleIds(envValue: string | undefined): string[] {
	if (!envValue) return [];

	return envValue
		.split(",")
		.map((item) => item.split(":")[0].trim())
		.filter((id) => id);
}

/**
 * 環境変数から設定を読み込む
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): BotConfig {
	return {
		botToken: env.DISCORD_BOT_TOKEN || "",
		guildId: env.DISCORD_GUILD_ID || "",
		readyChannelId: env.DISCORD_READY_CHANNEL_ID || "",
		wantedChannelId: env.DISCORD_WANTED_CHANNEL_ID || "",
		ignoreRoleIds: parseRoleIds(env.DISCORD_IGNORE_ROLES),
		viewerRoleIds: parseRoleIds(env.DISCORD_VIEWER_ROLES),
		assistant: env.ANTHROPIC_API_KEY
			? {
					anthropicApiKey: env.ANTHROPIC_API_KEY,
					model: env.ASSISTANT_MODEL || DEFAULT_ASSISTANT_MODEL,
					mcpUrl: env.ASSISTANT_MCP_URL || undefined,
				}
			: undefined,
	};
}

/**
 * 設定を検証し、未設定の必須環境変数ごとのエラーメッセージを返す
 */
export function validateConfig(config: BotConfig): string[] {
	const errors: string[] = [];

	if (!config.botToken) {
		errors.push("DISCORD_BOT_TOKEN is required");
	}

	if (!config.guildId) {
		errors.push("DISCORD_GUILD_ID is required");
	}

	if (!config.readyChannelId) {
		errors.push("DISCORD_READY_CHANNEL_ID is required");
	}

	if (!config.wantedChannelId) {
		errors.push("DISCORD_WANTED_CHANNEL_ID is required");
	}

	return errors;
}

export type { BotConfig };
