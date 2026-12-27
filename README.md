# Discord Hare Bot

ゲームルーム管理機能を持つDiscord Bot。Discord.jsとTypeScriptで構築。

## 機能

- 🎮 **ゲームルーム管理**: 指定VCへの参加で自動的にルームを作成
- 🎯 **チーム分け**: `/team`コマンドでメンバーをチーム分けし、チームごとのVCへ移動
- 🎲 **ランダム**: `/member`コマンドでメンバーを選択・並び替え、`/game pick`でゲームデータから選択
- 📅 **イベント連携**: Discordのスケジュールイベントと連携
- 💬 **ゲームの質問**: ルームでメンションすると、ルームのゲームについての質問に答える
- 💾 **永続化**: Bot再起動後も復元

## 必要環境

- Node.js 24以上
- DiscordのBotトークン
- 下の権限をBotに付けたDiscordサーバー

## Botの権限

Botのロールに次の権限を付ける。

- チャンネルを見る: ルームのチャンネルを操作する
- チャンネルの管理: ルームのチャンネルを作成・削除し、VCの名前を変える
- ロールの管理: 専用チャットを見られるメンバーと、ロック中のVCに入れるメンバーを決める
- 接続・メンバーを移動: メンバーをルームのVCへ移し、VCをロックする
- イベントの管理: イベントの場所をルームのVCへ移す
- メッセージの送信と投稿の作成・メッセージ履歴を読む: コマンドの結果や質問への答えを送り、過去の募集を読む

次のチャンネルに権限設定を加える場合は、そのチャンネルでBotに併記した権限を許可する。

- ルーム作成用VC: メンバーを移動
- ゲーム募集用チャンネル: チャンネルを見る・メッセージ履歴を読む

## インストール

1. リポジトリをクローン:

```bash
git clone https://github.com/secchanu/discord-hare-bot.git
cd discord-hare-bot
```

2. 依存関係をインストール:

```bash
npm install
```

3. 環境変数を設定:

```bash
cp .env.example .env
```

4. `.env`を編集:

```env
DISCORD_BOT_TOKEN=Botトークン
DISCORD_GUILD_ID=運用するサーバーのID
DISCORD_READY_CHANNEL_ID=ルーム作成用VC ID
DISCORD_WANTED_CHANNEL_ID=ゲーム募集用チャンネル ID
DISCORD_IGNORE_ROLES=除外するロールID（例: 123456789:管理者,987654321:Bot）
DISCORD_VIEWER_ROLES=専用チャットを常に見られるロールID（例: 123456789:モデレーター）
```

Claude APIのキーを設定すると、ゲームの質問に答える機能が有効になる:

```env
ANTHROPIC_API_KEY=Claude APIのキー
ASSISTANT_MODEL=質問に答えるモデル（既定: claude-opus-5-5）
ASSISTANT_MCP_URL=サーバー固有の情報（イベント・Botの使い方など）を返すMCPサーバーのURL（任意）
```

- 返信先の本文を読むため、Discord Developer PortalでMessage Content Intentを有効にする
- MCPサーバーはClaude APIのMCPコネクタがつなぐので、インターネットからHTTPSで届くURLにする
- 会話はルームごとに `sqlite/conversations.sqlite` に保存し、ルームを削除すると一緒に削除する
- リクエストごとのトークンの使用量をログに出す

## 使い方

### 開発環境

```bash
npm run dev
```

### 本番環境

```bash
npm run build
npm start
```

## コマンド

- `/room sync` - 専用チャットの権限を同期
- `/room vc [数]` - 追加VCを設定（最大25）
- `/room game [ロール]` - ルームのゲームを設定
- `/room lock` - 専用チャットが見えるメンバーだけがVCに入れるようにする（サーバーのブースターとオーナーのみ）
  - 専用チャットは一度VCに入ったメンバーにも見えるので、抜けても入り直せる。今VCにいるメンバーだけに絞り直すには `/room sync` を使う
- `/room unlock` - 誰でもVCに入れるように戻す
- `/room invite [メンバー]` - メンバーに専用チャットを見せて知らせる（ロック中のVCにも入れる）
  - イベントのルームでは、イベントが終わるまでロックと招待を使えない
- `/team random [数]` - メンバーをランダムにチーム分け（除外するメンバーは結果のメニューで選択）
- `/team current` - 今の追加VCの分かれ方をチームにする（ほかの方法で決めたチームを使うとき）
  - 決まったチームは、結果のボタンでチーム移動・全員集合ができる。2チームのときは、サイド交代でチーム1と2の移動先を入れ替えられる
- `/call [番号]` - 全メンバーを特定VCに移動
- `/member pick [数]` - メンバーをランダム選択
- `/member shuffle` - メンバーをランダムに並び替え
- `/game edit [ロール]` - ゲーム固有データを編集
- `/game pick` - ルームのゲームのデータからランダム選択

## ライセンス

MIT
