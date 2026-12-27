import {
	ChannelType,
	Collection,
	DiscordAPIError,
	type Guild,
	type GuildChannelManager,
	type GuildMember,
	type OverwriteData,
	OverwriteType,
	PermissionFlagsBits,
	RESTJSONErrorCodes,
	type Snowflake,
	type TextChannel,
	type VoiceBasedChannel,
	type VoiceState,
} from "discord.js";
import { defaultGame, type Game } from "../games/types";
import type { CreateRoomOptions, RoomData, RoomHooks, RoomSettings } from "./types";

// イベントの参加登録者を1回の API 呼び出しで取得できる最大数
const SUBSCRIBER_PAGE_SIZE = 100;

/**
 * カテゴリー・専用チャット・ボイスチャンネルからなるルーム
 * 状態の確定と永続化を先に行い、Discord への反映（チャンネル名など）はベストエフォートで行う
 */
export class Room {
	private readonly _guild: Guild;
	private channelManager: GuildChannelManager;
	private settings: RoomSettings;
	private hooks: RoomHooks;
	private hostname: string;
	private ownerId?: Snowflake;
	private _game: Game;
	private createdAt: Date;
	private _reserved: boolean;
	private _locked = false;

	public readonly eventId?: Snowflake;

	private categoryId?: Snowflake;
	private textChannelId?: Snowflake;
	private _voiceChannelId?: Snowflake;
	private additionalVoiceChannelIds: Snowflake[] = [];

	// 専用チャットとボイスチャンネルの権限の同期を1つずつ実行するための、最後に要求された同期
	private permissionSync: Promise<void> = Promise.resolve();

	// 連続したボイスチャンネル名の変更を最新の名前にまとめるための状態
	private desiredVoiceChannelName?: string;
	private renameInFlight = false;

	// 実行中の削除処理（削除中の呼び出しで共有する）
	private deletion?: Promise<boolean>;

	constructor(guild: Guild, options: CreateRoomOptions, settings: RoomSettings, hooks: RoomHooks) {
		this._guild = guild;
		this.channelManager = guild.channels;
		this.settings = settings;
		this.hooks = hooks;
		this.hostname = options.hostname;
		this.ownerId = options.ownerId;
		this._reserved = options.reserved ?? false;
		this.eventId = options.eventId;
		this._game = options.game ?? defaultGame;
		this.createdAt = new Date();
	}

	/**
	 * 永続化するデータを返す
	 */
	toData(): RoomData {
		if (!this.categoryId || !this.textChannelId || !this._voiceChannelId) {
			throw new Error("Room channels are not fully initialized");
		}

		return {
			id: this.categoryId,
			guildId: this._guild.id,
			hostname: this.hostname,
			ownerId: this.ownerId,
			gameId: this._game.id,
			reserved: this._reserved,
			locked: this._locked,
			createdAt: this.createdAt.toISOString(),
			channels: {
				categoryId: this.categoryId,
				textChannelId: this.textChannelId,
				voiceChannelId: this._voiceChannelId,
				additionalVoiceChannelIds: [...this.additionalVoiceChannelIds],
			},
			eventId: this.eventId,
		};
	}

	/**
	 * 永続化したデータからルームを復元する
	 * ゲームの解決は呼び出し側（RoomManager）が行う
	 */
	static fromData(
		guild: Guild,
		data: RoomData,
		game: Game,
		settings: RoomSettings,
		hooks: RoomHooks,
	): Room {
		const room = new Room(
			guild,
			{
				hostname: data.hostname,
				ownerId: data.ownerId,
				reserved: data.reserved,
				eventId: data.eventId,
				game,
			},
			settings,
			hooks,
		);

		room.categoryId = data.channels.categoryId;
		room.textChannelId = data.channels.textChannelId;
		room._voiceChannelId = data.channels.voiceChannelId;
		room.additionalVoiceChannelIds = [...data.channels.additionalVoiceChannelIds];
		room.createdAt = new Date(data.createdAt);
		room._locked = data.locked ?? false;

		return room;
	}

	/**
	 * カテゴリーのID（ルームのID）
	 */
	get id(): Snowflake | undefined {
		return this.categoryId;
	}

	get guild(): Guild {
		return this._guild;
	}

	get game(): Game {
		return this._game;
	}

	get reserved(): boolean {
		return this._reserved;
	}

	get voiceChannelId(): Snowflake | undefined {
		return this._voiceChannelId;
	}

	get additionalVoiceChannelCount(): number {
		return this.additionalVoiceChannelIds.length;
	}

	/**
	 * 専用チャット
	 */
	get textChannel(): TextChannel | undefined {
		if (!this.textChannelId) return undefined;
		const channel = this.channelManager.resolve(this.textChannelId);
		return channel?.type === ChannelType.GuildText ? channel : undefined;
	}

	/**
	 * メインのボイスチャンネル
	 */
	get voiceChannel(): VoiceBasedChannel | undefined {
		if (!this._voiceChannelId) return undefined;
		const channel = this.channelManager.resolve(this._voiceChannelId);
		return channel?.isVoiceBased() ? channel : undefined;
	}

	/**
	 * チャンネルがこのルームのボイスチャンネル（メイン・追加）か判定する
	 */
	hasVoiceChannel(channelId: Snowflake): boolean {
		return this._voiceChannelId === channelId || this.additionalVoiceChannelIds.includes(channelId);
	}

	/**
	 * メインと追加のボイスチャンネル
	 */
	private get voiceChannels(): VoiceBasedChannel[] {
		return [this._voiceChannelId, ...this.additionalVoiceChannelIds]
			.filter((id): id is Snowflake => Boolean(id))
			.map((id) => this.channelManager.resolve(id))
			.filter((ch): ch is VoiceBasedChannel => Boolean(ch?.isVoiceBased()));
	}

	/**
	 * ルームのボイスチャンネルにいる Bot 以外のメンバー
	 */
	get members(): Collection<Snowflake, GuildMember> {
		const voiceChannels = this.voiceChannels;
		const collection = new Collection<Snowflake, GuildMember>();
		if (!voiceChannels.length) return collection;

		const members = collection.concat(...voiceChannels.flatMap((vc) => vc.members));
		return members.filter((member) => !member.user.bot);
	}

	/**
	 * 指定した番号のボイスチャンネルにいる Bot 以外のメンバー
	 * 番号は moveMembers() と同じく、0 がメイン、1 以降が追加ボイスチャンネル
	 */
	membersIn(index: number): Collection<Snowflake, GuildMember> {
		const id = [this._voiceChannelId, ...this.additionalVoiceChannelIds][index];
		const channel = id ? this.channelManager.resolve(id) : null;
		if (!channel?.isVoiceBased()) return new Collection();
		return channel.members.filter((member) => !member.user.bot);
	}

	/**
	 * 予約（イベント連携）を解除する
	 * 削除の直前に呼ぶため、永続化はしない
	 * 削除されないまま Bot が再起動した場合は、起動時の reconcile が改めて解除する
	 */
	unreserve(): void {
		this._reserved = false;
	}

	/**
	 * ルームのチャンネルを作成する
	 * 途中で失敗した場合は、作成済みのチャンネルをベストエフォートで削除して再スローする
	 */
	async create(position?: number): Promise<Snowflake> {
		const createdChannelIds: Snowflake[] = [];

		try {
			const category = await this.channelManager.create({
				name: this.hostname,
				type: ChannelType.GuildCategory,
				position,
			});
			this.categoryId = category.id;
			createdChannelIds.push(category.id);

			const [textResult, voiceResult] = await Promise.allSettled([
				this.channelManager.create({
					name: "専用チャット",
					type: ChannelType.GuildText,
					parent: category,
					permissionOverwrites: this.textChannelOverwrites(this.allowedMemberIds([])),
				}),
				this.channelManager.create({
					name: this._game.name,
					type: ChannelType.GuildVoice,
					parent: category,
					bitrate: this._guild.maximumBitrate,
				}),
			]);

			if (textResult.status === "fulfilled") {
				this.textChannelId = textResult.value.id;
				createdChannelIds.push(textResult.value.id);
			}
			if (voiceResult.status === "fulfilled") {
				this._voiceChannelId = voiceResult.value.id;
				createdChannelIds.push(voiceResult.value.id);
			}
			if (textResult.status === "rejected") throw textResult.reason;
			if (voiceResult.status === "rejected") throw voiceResult.reason;

			this.hooks.persist(this);

			return this.categoryId;
		} catch (error) {
			await Promise.allSettled(createdChannelIds.map((id) => this.channelManager.delete(id)));
			this.categoryId = undefined;
			this.textChannelId = undefined;
			this._voiceChannelId = undefined;
			throw error;
		}
	}

	/**
	 * 誰もいない予約なしのルームを削除する
	 * 削除できるかは呼ばれるたびに判定し、削除中の呼び出しは実行中の削除処理を共有する
	 * チャンネルの削除に失敗した場合は再スローし、残ったチャンネルは起動時の reconcile が削除する
	 * @returns 削除できたか（予約中・メンバー在室の場合は false）
	 */
	async delete(): Promise<boolean> {
		if (this.deletion) return this.deletion;
		if (this._reserved || this.members.size) return false;

		const deletion = this.deleteChannels().then(() => true);
		this.deletion = deletion;

		try {
			return await deletion;
		} catch (error) {
			this.deletion = undefined;
			throw error;
		}
	}

	private async deleteChannels(): Promise<void> {
		// 子チャンネルを先に削除し、カテゴリーを最後に削除する
		const channelIds = [
			...this.additionalVoiceChannelIds,
			this._voiceChannelId,
			this.textChannelId,
			this.categoryId,
		].filter((id): id is Snowflake => Boolean(id));

		for (const id of channelIds) {
			await this.deleteChannelIfExists(id);
		}
	}

	/**
	 * チャンネルを削除する（既に存在しない場合は成功として扱う）
	 */
	private async deleteChannelIfExists(channelId: Snowflake): Promise<void> {
		try {
			await this.channelManager.delete(channelId);
		} catch (error) {
			if (isUnknownChannelError(error)) return;
			throw error;
		}
	}

	/**
	 * 専用チャットの閲覧者を、ルームの状態から決まる閲覧者にそろえる
	 * 予約中（イベントが有効な間）のルームの閲覧者は、イベントの参加登録者と今ボイスチャンネルにいるメンバー
	 * それ以外のルームの閲覧者は、今見えているメンバーと今ボイスチャンネルにいるメンバー
	 * 閲覧者は同期のたびに Discord から決め直すため、取りこぼした変化も次の同期で反映される
	 * ロック中は、ボイスチャンネルに入れるメンバーも閲覧者にそろえる
	 */
	syncViewers(): Promise<void> {
		return this.enqueueSync(() => this.applyViewers());
	}

	/**
	 * 専用チャットの閲覧者を、今見えているメンバーを含めずに決め直す
	 */
	resetViewers(): Promise<void> {
		return this.enqueueSync(() => this.applyViewers({ reset: true }));
	}

	/**
	 * メンバーを招待し、専用チャットの閲覧者に加える
	 * 予約中のルームの閲覧者は参加登録者から決め直すため、招待しても次の同期で外れる
	 */
	invite(memberId: Snowflake): Promise<void> {
		return this.enqueueSync(() => this.applyViewers({ invitedId: memberId }));
	}

	/**
	 * ロックを切り替え、ボイスチャンネルに反映する
	 * 反映に失敗してもやり直せるよう、状態が変わらなくても同期する
	 */
	setLocked(locked: boolean): Promise<void> {
		if (this._locked !== locked) {
			this._locked = locked;
			this.hooks.persist(this);
		}
		return this.syncViewers();
	}

	/**
	 * 同期を、前の同期が終わってから実行する
	 * 同期は実行時の状態から閲覧者を決めるため、古い状態の反映が新しい状態の反映を上書きしない
	 */
	private enqueueSync(apply: () => Promise<void>): Promise<void> {
		const sync = this.permissionSync.catch(() => {}).then(apply);
		this.permissionSync = sync;
		return sync;
	}

	private async applyViewers(
		options: { reset?: boolean; invitedId?: Snowflake } = {},
	): Promise<void> {
		const textChannel = this.textChannel;
		if (!textChannel) return;

		const currentIds = memberIdsAllowed(textChannel, PermissionFlagsBits.ViewChannel);

		let baseIds: Iterable<Snowflake> = [];
		if (this._reserved) baseIds = await this.fetchSubscriberIds();
		else if (!options.reset) baseIds = currentIds;
		const allowedIds = this.allowedMemberIds([
			...baseIds,
			...this.members.keys(),
			...(options.invitedId ? [options.invitedId] : []),
		]);

		if (!hasSameIds(allowedIds, currentIds)) {
			await this.setOverwrites(textChannel, this.textChannelOverwrites(allowedIds));
		}
		await this.applyLock(allowedIds);
	}

	/**
	 * すべてのボイスチャンネルの権限を、ロックの状態と入れるメンバーにそろえる
	 */
	private async applyLock(allowedIds: Set<Snowflake>): Promise<void> {
		await Promise.all(
			this.voiceChannels.map(async (channel) => {
				const closed =
					channel.permissionOverwrites.cache
						.get(this._guild.id)
						?.deny.has(PermissionFlagsBits.Connect) ?? false;
				const applied = this._locked
					? closed && hasSameIds(allowedIds, memberIdsAllowed(channel, PermissionFlagsBits.Connect))
					: !closed;
				if (!applied) await this.setOverwrites(channel, this.voiceChannelOverwrites(allowedIds));
			}),
		);
	}

	/**
	 * チャンネルの権限の上書きを置き換える（同期中に削除されたチャンネルは無視する）
	 */
	private async setOverwrites(
		channel: TextChannel | VoiceBasedChannel,
		overwrites: OverwriteData[],
	): Promise<void> {
		try {
			await channel.permissionOverwrites.set(overwrites);
		} catch (error) {
			if (isUnknownChannelError(error)) return;
			throw error;
		}
	}

	/**
	 * 専用チャットの閲覧と、ロック中のボイスチャンネルへの接続を許可するメンバー
	 * 管理者権限のない Bot は、見えないチャンネルや接続できないボイスチャンネルを編集・削除できないため、Bot 自身を加える
	 */
	private allowedMemberIds(viewerIds: Iterable<Snowflake>): Set<Snowflake> {
		return new Set([...viewerIds, this._guild.client.user.id]);
	}

	/**
	 * 専用チャットの権限の上書き（@everyone から隠し、常に見られるロールと許可したメンバーにだけ見せる）
	 * キャッシュにないユーザーは discord.js が上書きの種類を判別できないため、種類を指定する
	 */
	private textChannelOverwrites(allowedIds: Iterable<Snowflake>): OverwriteData[] {
		return [
			{ id: this._guild.id, type: OverwriteType.Role, deny: [PermissionFlagsBits.ViewChannel] },
			...this.settings.viewerRoleIds.map((id) => ({
				id,
				type: OverwriteType.Role,
				allow: [PermissionFlagsBits.ViewChannel],
			})),
			...[...allowedIds].map((id) => ({
				id,
				type: OverwriteType.Member,
				allow: [PermissionFlagsBits.ViewChannel],
			})),
		];
	}

	/**
	 * ボイスチャンネルの権限の上書き（ロック中は、許可したメンバーだけが接続できる）
	 */
	private voiceChannelOverwrites(allowedIds: Iterable<Snowflake>): OverwriteData[] {
		if (!this._locked) return [];
		return [
			{ id: this._guild.id, type: OverwriteType.Role, deny: [PermissionFlagsBits.Connect] },
			...[...allowedIds].map((id) => ({
				id,
				type: OverwriteType.Member,
				allow: [PermissionFlagsBits.Connect],
			})),
		];
	}

	/**
	 * 今の専用チャットの閲覧者
	 */
	private currentViewerIds(): Set<Snowflake> {
		const textChannel = this.textChannel;
		return this.allowedMemberIds(
			textChannel ? memberIdsAllowed(textChannel, PermissionFlagsBits.ViewChannel) : [],
		);
	}

	/**
	 * 連携先のイベントの参加登録者をすべて取得する
	 */
	private async fetchSubscriberIds(): Promise<Snowflake[]> {
		if (!this.eventId) return [];

		const ids: Snowflake[] = [];
		let after: Snowflake | undefined;
		while (true) {
			const page = await this._guild.scheduledEvents.fetchSubscribers(this.eventId, {
				limit: SUBSCRIBER_PAGE_SIZE,
				after,
			});
			ids.push(...page.keys());
			if (page.size < SUBSCRIBER_PAGE_SIZE) return ids;
			after = page.lastKey();
		}
	}

	/**
	 * ゲームを設定し、ボイスチャンネル名に反映する
	 * ロールの検証とゲームの解決は RoomManager.changeGame() が行う
	 */
	setGame(game: Game): void {
		if (this._game.id === game.id) return;

		this._game = game;
		this.hooks.persist(this);

		this.requestVoiceChannelRename(game.name);
	}

	/**
	 * 追加ボイスチャンネルの数を設定する
	 */
	async setAdditionalVoiceChannels(count: number): Promise<number> {
		const current = this.additionalVoiceChannelIds.length;
		const diff = count - current;

		try {
			if (diff > 0) {
				for (let i = 0; i < diff; i++) {
					const index = this.additionalVoiceChannelIds.length + 1;
					if (!this.categoryId) {
						throw new Error("Category ID not set");
					}
					const channel = await this.channelManager.create({
						name: `VC [${index}]`,
						type: ChannelType.GuildVoice,
						parent: this.categoryId,
						bitrate: this._guild.maximumBitrate,
						// 指定しなければ、カテゴリーの権限を引き継ぐ
						permissionOverwrites: this._locked
							? this.voiceChannelOverwrites(this.currentViewerIds())
							: undefined,
					});
					this.additionalVoiceChannelIds.push(channel.id);
				}
				// 作成中に変わったロックの状態と閲覧者を反映する
				await this.enqueueSync(() => this.applyLock(this.currentViewerIds()));
			} else if (diff < 0) {
				const toDelete = this.additionalVoiceChannelIds.splice(diff);
				await Promise.all(toDelete.map((id) => this.deleteChannelIfExists(id)));
			}
		} catch (error) {
			// 途中で失敗しても、作成・削除できた分は状態に反映済みのため、保存してから再スローする
			try {
				this.hooks.persist(this);
			} catch (persistError) {
				console.error("[Room] Failed to persist after partial VC change:", persistError);
			}
			throw error;
		}

		if (diff !== 0) {
			this.hooks.persist(this);
		}

		return this.additionalVoiceChannelIds.length;
	}

	/**
	 * メンバーを指定した番号のボイスチャンネルに移動する
	 * @returns 移動できたか
	 */
	async moveMembers(voiceState: VoiceState, index = 0): Promise<boolean> {
		const vcIds = [this._voiceChannelId, ...this.additionalVoiceChannelIds];
		const targetVcId = vcIds[index];

		if (!targetVcId) return false;
		if (voiceState.channelId === targetVcId) return true;

		try {
			await voiceState.setChannel(targetVcId);
			return true;
		} catch {
			// メンバーが直前に自分で移動・切断しただけでも失敗するため、失敗は戻り値だけで伝える
			return false;
		}
	}

	/**
	 * ルームのメンバー全員を指定した番号のボイスチャンネルに集める
	 * @returns 全員を移動できたか
	 */
	async callMembers(index = 0): Promise<boolean> {
		const results = await Promise.all(
			this.members.map((member) => this.moveMembers(member.voice, index)),
		);
		return results.every(Boolean);
	}

	/**
	 * ボイスチャンネル名の変更を要求する
	 * チャンネル名の変更には10分に2回のレート制限があるため、連続した要求は最新の名前だけを反映する
	 */
	private requestVoiceChannelRename(name: string): void {
		this.desiredVoiceChannelName = name;
		if (this.renameInFlight) return;

		this.renameInFlight = true;
		void (async () => {
			try {
				while (true) {
					const target = this.desiredVoiceChannelName;
					if (!target || !this._voiceChannelId) return;

					const voiceChannel = this.channelManager.resolve(this._voiceChannelId);
					if (!voiceChannel || voiceChannel.name === target) return;

					await voiceChannel.setName(target);

					// 待機中に新しい名前が要求されていなければ完了する
					if (this.desiredVoiceChannelName === target) return;
				}
			} catch (error) {
				console.error("[Room] Failed to rename voice channel:", error);
			} finally {
				this.renameInFlight = false;
			}
		})();
	}
}

/**
 * チャンネルの権限の上書きで、権限を個別に許可されているメンバー
 */
function memberIdsAllowed(
	channel: TextChannel | VoiceBasedChannel,
	permission: bigint,
): Set<Snowflake> {
	return new Set(
		channel.permissionOverwrites.cache
			.filter(
				(overwrite) => overwrite.type === OverwriteType.Member && overwrite.allow.has(permission),
			)
			.map((overwrite) => overwrite.id),
	);
}

function hasSameIds(a: Set<Snowflake>, b: Set<Snowflake>): boolean {
	return a.size === b.size && [...a].every((id) => b.has(id));
}

/**
 * Discord API の Unknown Channel エラーか判定する
 */
function isUnknownChannelError(error: unknown): boolean {
	return error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownChannel;
}
