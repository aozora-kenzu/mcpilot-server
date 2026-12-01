# antigravity-gemini-mcp（日本語ガイド）

[English README](./README.md)

> **免責事項:** 本ツールは非公式のコミュニティ製ツールであり、Google とは一切関係ありません。

**Antigravity.app をメインの実装環境**にしながら、**計画立案・コード調査・テスト検収だけを別枠の Gemini（Web / モバイル / Antigravity 内蔵ブラウザ）に任せる**ための、依存ゼロのローカル MCP サーバー（Streamable HTTP + OAuth 2.1）です。

---

## できること（開発フロー）

1. **計画（Gemini・Antigravity クォータ消費 0）**
   - Gemini がローカルのコードや **Antigravity の最新会話文脈（`read_antigravity_session`）** を直接読み取り、実装計画を `.gemini-collab/PLAN.md` に書き出します。
2. **実装（Antigravity.app）**
   - Antigravity は `PLAN.md` に沿って実装だけに集中するため、トークン消費を大幅に抑えられます。
3. **テスト＆検収（Gemini・Antigravity クォータ消費 0）**
   - Gemini が `git_diff` で差分を確認し、`run_tests` でテストを実行して `.gemini-collab/REVIEW.md` に結果を返します。

---

## かんたん導入ガイド（約 5 分）

### いちばん簡単：AI に丸投げセットアップ

手順を手動で打つのが面倒な場合は、Antigravity に以下をそのまま貼るだけで導入できます：

```text
https://github.com/tamekuniz/antigravity-gemini-mcp をクローンして、.env の ALLOWED_ROOTS を自分のプロジェクト親フォルダに設定し、skill 配下の /gemini・/relay・gemini-collab スキルを ~/.agents/skills/ にコピーして、常駐デーモンを起動（macOS なら npm run daemon:install）してください。最後に通常ブラウザで https://gemini.google.com/customize/connectors を開き、貼り付ける Public MCP URL と AUTH_SECRET を教えてください。
```

### 事前準備

- **Node.js 20 以上**
- **cloudflared**（ローカルサーバーを HTTPS 公開するため）
  - macOS の場合：`brew install cloudflared`

---

### Step 1. クローンと設定

```bash
git clone https://github.com/tamekuniz/antigravity-gemini-mcp.git
cd antigravity-gemini-mcp
cp .env.example .env
```

`.env` を開き、`ALLOWED_ROOTS` に Gemini から参照を許可するプロジェクト親フォルダを設定します（カンマ区切りで複数指定可）。

```env
ALLOWED_ROOTS=/Users/yourname/Projects
```

---

### Step 2. サーバー＋HTTPS トンネルを起動

#### macOS で自動常駐させる場合（おすすめ）

```bash
npm run daemon:install   # LaunchAgent を登録してバックグラウンド常駐起動
npm run status           # 公開 MCP URL と AUTH_SECRET を表示
```

※停止・解除したいときは `npm run daemon:uninstall` を実行します。

#### 都度ターミナルで起動する場合（macOS / Linux）

```bash
npm run tunnel
```

#### Windows など他 OS の場合

```bash
npm start
```
起動した `http://127.0.0.1:8787` を Cloudflare Tunnel 等で HTTPS 公開してください。

起動できたら、`npm run status`（または起動ログ）に表示される以下の 2 つを控えます：
- **Public MCP URL**：`https://xxxx-xxxx.trycloudflare.com/mcp`
- **AUTH_SECRET**：初回起動時に自動生成されるシークレット（`.state/auth_secret` に保存）

---

### Step 3. Gemini にカスタムアプリとして登録（重要ポイントあり！）

> **⚠️ 重要：初回の登録だけは Chrome / Safari などの通常ブラウザで行ってください！**
> Antigravity.app の内蔵ブラウザから初回登録を行うと、Google のアカウント連携確認画面（iframe）がサードパーティ Cookie 制約で **401 エラー** になることがあります。
> **通常ブラウザで登録すればアカウント単位で同期される**ため、登録完了後に Antigravity.app の内蔵ブラウザをリロードするだけでそのまま使えるようになります！

1. **通常ブラウザ（Chrome 等）** で **`https://gemini.google.com/customize/connectors`** を開く
   - ⚠️ **Antigravity.app の内蔵ブラウザでログインしているのと同じ Google アカウント**（例：Pro プランのアカウント）であることを左下アイコンで確認してください。
2. 右上の **`+ カスタム`** をクリック
3. 以下を入力して **`次へ`** をクリック：
   - **MCP サーバーの URL**：Step 2 で控えた `https://.../mcp`
   - **クライアント ID / シークレット**：**空欄のまま**（Dynamic Client Registration で自動発行されます）
4. 確認モーダルに同意して **`接続`** → Google アカウント連携を承認
5. `antigravity-gemini-mcp` の認可画面が開いたら、Step 2 の **`AUTH_SECRET`** を入力して **「許可して接続する」** をクリック
6. 連携サービス一覧の一番下（**カスタムアプリ**）に **`Antigravity Gemini Mcp`** が表示されれば完了です！

---

### Step 4. 動作確認

Antigravity.app の内蔵ブラウザ（または通常ブラウザ）で `https://gemini.google.com/app` を開き（すでに開いていた場合は再読み込み）、チャット欄に以下を送ってみてください：

```text
@Antigravity Gemini Mcp で list_projects を実行して
```

ローカルのプロジェクト一覧が返ってくれば接続成功です！🎉

---

### Step 5. Antigravity 用スキル（`/gemini`・`/relay`）を入れる

同梱のスキルを配置すると、Antigravity.app のチャットから 1 コマンドで Gemini と連携できるようになります：

```bash
mkdir -p ~/.agents/skills/gemini-collab ~/.agents/skills/relay ~/.agents/skills/gemini
cp skill/gemini-collab/SKILL.md ~/.agents/skills/gemini-collab/SKILL.md
cp skill/relay/SKILL.md ~/.agents/skills/relay/SKILL.md
cp skill/gemini/SKILL.md ~/.agents/skills/gemini/SKILL.md
```

**使い方（`/gemini` と `/relay` は同じ動作です）：**
- `/gemini <やりたいこと>`：Antigravity の会話文脈を共有して Gemini に計画作成 → Antigravity で実装 → Gemini でテスト検収
- テキストやエラーログをコピーして `/gemini` だけ打つ：クリップボード内容を Gemini にリレー
- `/gemini review`：変更差分（`git_diff`）とテスト（`run_tests`）の検収を Gemini に依頼
- `/gemini apply`：Gemini が書いた `PLAN.md` / `REVIEW.md` を Antigravity で実装

---

## よくあるつまずき（トラブルシューティング）

| 症状 | 原因と対処 |
| :--- | :--- |
| 内蔵ブラウザで接続時に Google の **401 エラー** が出る | 内蔵ブラウザの Cookie 制約です。初回登録だけ **Chrome 等の通常ブラウザ** で行い、登録後に内蔵ブラウザをリロードしてください。 |
| Chrome で登録したのに内蔵ブラウザに出てこない | Chrome と内蔵ブラウザで **別の Google アカウント** にログインしている可能性があります。左下のアカウントを確認して同じアカウントで登録してください。 |
| Mac 再起動後に繋がらなくなった | Quick Tunnel は再起動のたびに URL が変わります。`npm run status` で新しい URL を確認するか、下の「固定 URL 化」を設定してください。 |

### URL を固定したい場合（Cloudflare Named Tunnel・無料）

毎回 URL が変わるのを防ぎたい場合は、Cloudflare Zero Trust（無料枠）で Named Tunnel を作成し、`.env` に以下を追記して `npm run daemon:install` で再起動するだけです：

```env
CLOUDFLARED_TUNNEL_TOKEN=取得したトークン
PUBLIC_BASE_URL=https://mcp.yourdomain.com
```

---

## セキュリティについて

- **ディレクトリ制限**：`ALLOWED_ROOTS` 外のパスへのアクセスはシンボリックリンク解決後にすべて拒否します。
- **ソースコード編集不可**：Gemini が書き込めるのは `write_plan_file` による `.md` / `.txt` のみです。
- **テストコマンド制限**：`run_tests` はローカルでシェルコマンドを実行します。`AUTH_SECRET` は厳重に管理し、必要に応じて `.env` の `ALLOWED_TEST_PREFIXES`（例：`npm,pnpm,pytest,go,cargo,node`）で実行可能コマンドを制限してください。
- **会話文脈の共有**：`read_antigravity_session` はユーザー発言とアシスタント返答の本文のみを抽出します（ツール実行の生ログや思考ログは除外）。無効化したい場合は `.env` に `ALLOW_ANTIGRAVITY_SESSIONS=false` を設定してください。
- **秘密情報の除外**：`.env`、`.state/`、`logs/` は `.gitignore` で除外されています。絶対にコミットしないでください。

## セルフテスト

```bash
npm test
```

## ライセンス

MIT
