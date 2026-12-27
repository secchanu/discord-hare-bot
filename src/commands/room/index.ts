import { SlashCommandBuilder } from "discord.js";
import { DISCORD_LIMITS } from "../../constants";
import type { CommandHandler } from "../types";
import { handleGame } from "./game";
import { handleInvite } from "./invite";
import { handleLock } from "./lock";
import { handleSync } from "./sync";
import { handleVc } from "./vc";

/**
 * /room コマンド
 * ルームを設定するサブコマンドをまとめる
 */
export const roomCommand: CommandHandler = {
	data: new SlashCommandBuilder()
		.setName("room")
		.setDescription("ルームの設定")
		.addSubcommand((subcommand) => subcommand.setName("sync").setDescription("専用チャットの同期"))
		.addSubcommand((subcommand) =>
			subcommand
				.setName("vc")
				.setDescription(`追加VC数の変更（${DISCORD_LIMITS.MAX_ADDITIONAL_VOICE_CHANNELS}個まで）`)
				.addIntegerOption((option) =>
					option
						.setName("number")
						.setDescription("VC数（指定無しの場合無し）")
						.setMinValue(0)
						.setMaxValue(DISCORD_LIMITS.MAX_ADDITIONAL_VOICE_CHANNELS),
				),
		)
		.addSubcommand((subcommand) =>
			subcommand
				.setName("game")
				.setDescription("ゲームの変更")
				.addRoleOption((option) =>
					option.setName("game").setDescription("ゲーム").setRequired(true),
				),
		)
		.addSubcommand((subcommand) =>
			subcommand
				.setName("lock")
				.setDescription("専用チャットが見えるメンバーだけがVCに入れるようにする（ブースター限定）"),
		)
		.addSubcommand((subcommand) =>
			subcommand.setName("unlock").setDescription("誰でもVCに入れるように戻す"),
		)
		.addSubcommand((subcommand) =>
			subcommand
				.setName("invite")
				.setDescription("メンバーに専用チャットを見せ、ロック中のVCにも入れるようにする")
				.addUserOption((option) =>
					option.setName("member").setDescription("招待するメンバー").setRequired(true),
				),
		),

	async execute(interaction, ctx) {
		const subcommand = interaction.options.getSubcommand();

		switch (subcommand) {
			case "sync":
				await handleSync(interaction, ctx);
				break;
			case "vc":
				await handleVc(interaction, ctx);
				break;
			case "game":
				await handleGame(interaction, ctx);
				break;
			case "lock":
				await handleLock(interaction, ctx, true);
				break;
			case "unlock":
				await handleLock(interaction, ctx, false);
				break;
			case "invite":
				await handleInvite(interaction, ctx);
				break;
		}
	},
};
