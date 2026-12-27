import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { apiRequest } from "../../testing/discord/server";
import { createWorld, type World } from "../../testing/world";

let world: World;

beforeEach(async () => {
	world = await createWorld();
});

afterEach(() => {
	world.dispose();
});

describe("実行条件", () => {
	it("ルーム外から実行した場合は実行者にだけエラーを返す", async () => {
		const { members } = await world.setupRoom("alice");
		const bob = world.addMember("bob");

		const run = await members[0].run("room invite", world.generalChannel, { member: bob });

		expect(run.publicMessages).toEqual([]);
		expect(run.privateMessages).toEqual(["このコマンドはルーム内でのみ使用できます"]);
	});

	it("イベントのルームには招待できない", async () => {
		await world.createScheduledEvent("大会", world.readyChannel);
		const room = world.findRoom("大会");
		if (!room) throw new Error("イベントのルームが作られていません");
		const [alice, bob] = [world.addMember("alice"), world.addMember("bob")];
		await alice.joinVoice(room.voiceChannel);

		const run = await alice.run("room invite", room.textChannel, { member: bob });

		expect(run.privateMessages).toEqual([
			"イベントのルームでは使えません\nイベントに「興味あり」を付けた人には専用チャットが見えます",
		]);
		expect(bob.canView(room.textChannel)).toBe(false);
	});
});

describe("招待", () => {
	it("招待したメンバーに専用チャットが見えるようになる", async () => {
		const { room, members } = await world.setupRoom("alice");
		const bob = world.addMember("bob");

		await members[0].run("room invite", room.textChannel, { member: bob });

		expect(bob.canView(room.textChannel)).toBe(true);
	});

	it("実行者の表示名にメンションが含まれていても、招待したメンバーにだけ専用チャットで通知する", async () => {
		const { room, members } = await world.setupRoom("@everyone");
		const bob = world.addMember("bob");

		await members[0].run("room invite", room.textChannel, { member: bob });

		expect(world.botMessages(room.textChannel).map((message) => message.notified)).toContainEqual({
			everyone: false,
			roleIds: [],
			userIds: [bob.id],
		});
	});

	it("ロックの前と後のどちらに招待したメンバーも、ロック中のボイスチャンネルに入れる", async () => {
		const { room, members } = await world.setupRoom("alice");
		const [bob, carol] = [world.addMember("bob"), world.addMember("carol")];
		members[0].boost();
		await members[0].run("room invite", room.textChannel, { member: bob });
		await members[0].run("room lock", room.textChannel);

		await members[0].run("room invite", room.textChannel, { member: carol });

		expect([bob, carol].map((member) => member.canConnect(room.voiceChannel))).toEqual([
			true,
			true,
		]);
	});

	it("招待に失敗した場合は実行者にだけ伝える", async () => {
		const { room, members } = await world.setupRoom("alice");
		world.server.fail(apiRequest("PATCH", new RegExp(`^/channels/${room.textChannel.id}$`)));

		const run = await members[0].run("room invite", room.textChannel, {
			member: world.addMember("bob"),
		});

		expect(run.publicMessages).toEqual([]);
		expect(run.privateMessages).toEqual(["招待中にエラーが発生しました"]);
	});
});
