# Story Hosted

Hosted 是显式启动的 Node Web/API + PostgreSQL 模式。`dev`、静态 build/preview 仍是本机模式，不需要账号或数据库，不能用于公网。每个账号的数据仍独立；只有工作区所有者能主动邀请其它账号只读查看指定模块，站点管理员不因角色获得工作区权限。注册后仅管理员可批准或拒绝；新账号无演示数据，也不会读取或导入同源 `localStorage` 的旧数据。语言和外观偏好仍是浏览器设置。

## 在 Ubuntu LTS 上准备独立服务

1. 在 VM 安装 Node.js 22.12+、受支持的 PostgreSQL（例如 PostgreSQL 17）及 HTTPS 反代。用专用的非超级用户作为应用数据库所有者。在本机 `sudo -u postgres psql` 执行：

   ```sql
   CREATE ROLE udon LOGIN;
   \password udon
   CREATE DATABASE udon OWNER udon;
   ```

   `\password` 会隐藏数据库密码输入。PostgreSQL 只监听 `localhost`，`pg_hba.conf` 仅允许所需的本机连接（应用使用 `host udon udon 127.0.0.1/32 scram-sha-256` 并放在更宽泛的规则之前）。生产网络和云防火墙/安全组不开放 5432 或 Node 端口。数据库使用自己的持久数据目录，例如 `/var/lib/postgresql` 所挂载的数据盘；不要把它放进应用版本目录。单独安排数据库备份并演练恢复。

2. 在应用版本目录执行 `npm ci`、`npm run build`。把 `deploy/hosted.env.example` 复制为 `/etc/udon/hosted.env`，改填真实 HTTPS origin、端口和 URL 编码后的数据库凭据。用专用服务账号 `udon-web`，配置文件只允许该账号和 root 读取（例如 `root:udon-web`、`0640`）。应用目录 `/opt/udon/current` 对服务账号只需可读。不要提交实际环境文件、密码或数据。

3. 从应用目录运行迁移。首个管理员可通过下节的网页设置，或仍由受信运维命令直接建立：

   ```bash
   sudo -u udon-web /usr/bin/node --env-file=/etc/udon/hosted.env server/maintain.js migrate
   sudo -u udon-web /usr/bin/node --env-file=/etc/udon/hosted.env server/maintain.js create-admin <username>
   ```

   管理命令会要求输入两次密码，终端不回显；不要把密码放在命令参数、shell 历史、环境变量或日志里。它不会提升已有账号，也不能注册第二个初始管理员。没有默认账号或默认密码。已加载配置时也可使用 `npm run db:migrate` 和 `npm run admin:create -- <username>`。

4. 在版本目录执行 `sudo install -m 0644 deploy/udon.service /etc/systemd/system/udon.service`（若 `/usr/bin/node` 或 `/opt/udon/current` 不同，先核对单元文件），再按下节切换版本并启动。Node 只监听 `127.0.0.1`。在现有 TLS 虚拟主机中配置反代，例如 Nginx：

   ```nginx
   location / {
       client_max_body_size 6m;
       proxy_pass http://127.0.0.1:8787;
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
   }
   ```

   由 TLS 虚拟主机配置证书、HTTP 到 HTTPS 的跳转及 HSTS。转发时覆盖 `X-Real-IP`，不要透传来访者填写的值；只有这样才启用 `UDON_TRUST_PROXY=1`。避免记录请求体或 Cookie。不要在公网配置启用 `UDON_ALLOW_HTTP_LOOPBACK`。

## 按需启用网页首登设置

- 只有账号表全空才能启用网页设置；已有普通账号（含待审或拒绝）但没有管理员时，继续用受信 `create-admin` 以不同用户名建立新管理员，不调整已有账号。
- 操作者仅在自己的受保护设备上生成 32 个密码学安全随机字节，编码为 64 位小写十六进制设置码。对**编码后的文本**取 UTF-8 的 SHA-256 小写十六进制摘要，不对原始字节取摘要。建议有效期 15 分钟；数据库最多接受 30 分钟。
- 停止旧版 Hosted 写入后，通过受信运维通道将只有 `sha256` 和 `expiresAt`（UTC ISO 时间）的单行 JSON 从非交互 stdin 传给 `node server/maintain.js bootstrap:activate`（与其他维护命令使用同一配置）。不要通过参数、文件、聊天、URL 或日志传送、保存明码；仅由操作者在受保护设备上向真实 HTTPS 的 **Story** 设置表单输入。部署不会自动激活。重新加载登录页后，仅当授权有效才会显示设置表单。
- `node server/maintain.js bootstrap:revoke` 无需输入，可重复执行。过期或撤销后不能再使用；成功创建首个管理员时同一事务消耗授权并关闭入口。空库初始化前普通注册不可用；初始化后注册一律待管理员审批。

## 按版本发布和回滚

- 只取已验收的**完整提交 SHA**，将源码放在 `/opt/udon/releases/<SHA>`，在该目录用锁文件执行 `npm ci`、`npm run build`。准备阶段不覆盖正在使用的版本。保留上一个版本目录；`/etc/udon/hosted.env` 与 PostgreSQL 持久卷都在发布目录之外。
- **版本号。** Hosted 左侧栏（工作区列表下方）居中分三行显示 `VER.` / `YYMMDD` / `HHmmss`（`BUILD_VERSION` 为 12 位 `YYMMDDHHmmss`），取被构建提交的 committer 时间，固定换算到 UTC+8；不使用构建机当前时间，同一 SHA 构建出的 `dist` 逐字节相同。`npm run build` 依次取：环境变量 `UDON_BUILD_COMMIT_TIME`（带时区的 ISO 时间，如 `2026-12-10T22:49:00+08:00`，格式错误则构建失败）→ `git archive` / GitHub tarball 解包时由 `.gitattributes` export-subst 写入的 `scripts/commit-time.txt` → 有 `.git` 时 `git log -1 --format=%cI HEAD`；都拿不到时 `BUILD_VERSION` 为 `UNKNOWN`，显示 `VER.` / `------` / `------`（构建输出同样打印 `Build version: …` 及来源）。若发布目录既无 `.git` 也不是 export-subst 解包，构建前设置 `UDON_BUILD_COMMIT_TIME="$(git -C <仓库> log -1 --format=%cI <SHA>)"`。核对线上版本：
  ```bash
  curl -fsS https://<host>/src/build-info.js    # export const BUILD_VERSION = "261210224900";
  TZ=Asia/Shanghai date -d "$(git log -1 --format=%cI <SHA>)" +%y%m%d%H%M%S
  ```
  两者应一致（也可直接看左侧栏底部版本）。PR head 与合并后的 main 提交时间不同，号码不同属预期。
- 首次按上文迁移并选择一种方式建立管理员。更新前安排停写窗口，保留并验证数据库备份，再用**目标版本**的 `server/maintain.js migrate`；完成后才切换服务入口。例如在目标版本目录执行：

  ```bash
  release_dir="$(pwd -P)"  # /opt/udon/releases/<SHA>
  sudo ln -s "$release_dir" /opt/udon/current.next
  sudo mv -Tf /opt/udon/current.next /opt/udon/current
  sudo systemctl daemon-reload
  sudo systemctl enable udon.service
  sudo systemctl restart udon.service
  sudo systemctl is-active udon.service
  ```

  在真实 HTTPS origin 检查首页含 `name="udon-mode" content="hosted"`、匿名 `GET /api/workspace` 返回 **401**，再验证注册后的待审拦截、管理员审批和独立账号读写。只检查静态资源 HTTP 200 不算上线成功。
- 回滚先停写，并撤销未用的首登授权。首登迁移只新增一个表，旧版可忽略。**只有旧版本兼容当前 schema 和快照**时，才可把 `current` 切回旧版本目录并重启。旧版解析器可能拒绝 Wiki 的页层级或页引用，也可能丢弃架构图字段；已接收新版写入就不能盲切旧二进制。保留上线后的备份，优先向前修复；确需恢复时，将经验证的上线前备份恢复到独立数据库，复核数据和认证后再切换连接，并明确如何处理上线后的修改。
- 工作区归档只增加账号快照 JSON 字段，不需要 SQL 迁移；不识别归档字段的旧版仍不能安全接管这些快照（可能错误显示归档工作区或拒绝全部工作区均已归档的快照）。
- **Story WIKI 不需要 SQL 迁移。** 页面保存在 v2 账号快照的 `customers[].wikiPages`，不改 EVENT、权限、GET 或备份格式。发布时先暂停写入、确认备份，再切换整套前后端。新版 Hosted 要求 `/api/workspace` PUT 声明 `X-Udon-Workspace-Writer: wiki-v2`（WIKI v4 标签页起由 `wiki-v1` 升级；旧缓存页面保存时得到 `409 workspace_conflict`，刷新即可）（反代须保留此头）；旧浏览器即使读到最新 revision，写入仍返回 `409 workspace_conflict`，不会覆盖数据，可先导出未确认副本并刷新。**这不保护回退到旧服务**：#20 等旧版服务没有写入保护，并会在校验时丢弃 `wikiPages`。新版已有写入后，不得盲回退到旧版可写服务或混用新旧服务；先停写并备份新版数据，优先向前修复。WIKI v4 页面带 `tag/date/time` 后，`wiki-v1` 前后端的白名单会把这类账号快照判为无效，回退只能用升级前备份。
- **工作区共享需要 `004-customer-sharing.sql`**（`npm run db:migrate`）。只新增共享锚点、逐账号授权及最少审计元数据表，不迁移、不复制工作区内容，不改 v1/v2 JSON 备份。共享请求从原所有者最新已提交的快照读取，授权来源不是站点管理员角色。`/api/workspace` PUT 仍要求当前写入版本（现为 `wiki-v3`），有成员或待接受邀请时还要求 `X-Udon-Workspace-Operation: edit|import|restore`；反代需透传两者。共享期间阻止删除相关工作区、任何全量恢复，以及覆盖共享工作区的模块导入。归档暂停读取、邀请和改范围（`409 share_archived`），恢复同一工作区会恢复原授权；禁用账号会在同一事务删除它收到和发出的授权，重新启用不会恢复旧授权。
- **共享中心需要 `005-share-empty-modules.sql`**（`npm run db:migrate`）：允许授权模块位图为 0，不改写现有数据，用于“保留成员但暂不分享任何模块”；接收人的列表、读取、接受、拒绝和退出都排除 0 模块授权，待接受邀请也可改范围。升级前同样停写并备份；004 版本服务不识别 0 模块授权，有此类授权后不得回退到旧的可写服务。
- **EVENT 并入 WIKI 需要 `006-drop-event-share.sql` 和存量转换脚本。** EVENT 模块已移除：每条旧 event 转为顶层带标签（event/meeting/incident）的 WIKI 页，正文中的人员、页面和工作卡引用转为 `udon-wiki:` Markdown 链接，ARCH 节点的 `eventId` 改指向对应页；`eventFolders` 直接丢弃。写入版本升为 `X-Udon-Workspace-Writer: wiki-v3`，旧缓存页面保存得到 `409 workspace_conflict`，刷新即可。006 清除共享授权的 EVENT 位（16），原“全部模块”(63) 变为 47，仍显示为全部；审计历史不改。顺序固定：停写并备份 → 部署新版本并 `npm run db:migrate`（应用 006）→ 恢复服务 → 运行转换脚本。新版在脚本执行前读取旧快照时会现场转换（GET、保存、共享投影和导入保护都一致），因此可先上线再转换；**不得反过来**，旧版本无法读取转换后的快照。先在隔离的恢复库上 dry-run（只读，按账号快照逐行输出 JSON：event 数、生成页数、ID 重映射、引用数核对、ARCH 关联解析和错误）：

  ```sh
  sudo -u udon-web /usr/bin/node --env-file=/etc/udon/hosted.env scripts/migrate-legacy-events.js
  sudo -u udon-web /usr/bin/node --env-file=/etc/udon/hosted.env scripts/migrate-legacy-events.js --apply
  ```

  `--apply` 在一个事务中转换所有仍含 `events`/`eventFolders` 的快照，每行 revision+1；任一快照失败则整体回滚并以非零状态退出。脚本幂等，再次运行报告 0 个快照。旧字段不再保留，**回滚只能恢复上线前备份**（旧版本不认识转换后的带标签页和 `wiki-v3`）。
- **ARCH 多链接不需要 SQL 迁移。** 图元可关联多个 WIKI 页、STORY 节点、TRACK 或工作卡，连线端点可固定连接边（`side`）。只有一个 WIKI 链接的图元仍存为旧的 `link`，未选择连接边的端点不写 `side`，因此未用新功能的快照与上一版字节一致。写入版本升为 `X-Udon-Workspace-Writer: arch-v4`：旧缓存页面保存得到 `409 workspace_conflict`，保留未确认副本，不覆盖数据；若它读到含 `links`/`side` 的快照会加载失败而不写入；刷新即加载新版本，数据不丢。上一版会拒绝含 `links`/`side` 的整个账号快照，回退前先停写备份，再用有损降级脚本（每个图元只保留第一个 WIKI 链接，其余链接和全部 `side` 丢弃；逐账号输出受影响的图、图元、丢弃链接和 `side` 计数）：

  ```sh
  sudo -u udon-web /usr/bin/node --env-file=/etc/udon/hosted.env scripts/downgrade-arch-links.js
  sudo -u udon-web /usr/bin/node --env-file=/etc/udon/hosted.env scripts/downgrade-arch-links.js --apply
  ```

  默认只读 dry-run；`--apply` 在一个事务中按 revision 乐观锁改写，每行 revision+1，任一快照失败则整体回滚；再次运行报告 0 个快照。降级后再切回旧版本。
- **会话续期需要 `008-session-created.sql`**（`npm run db:migrate`，启动前 `verifySchema` 会检查）。只给 `udon_session` 新增 `created_at`（默认 `now()`），存量会话从迁移时刻起算 7 天上限；回滚时切回旧版本并保留该列即可（旧版服务忽略该列，`verifySchema` 也不检查多出来的已应用迁移）；不要单独删列，否则 `udon_migration` 仍记着 008，再次升级会跳过它而续期查询失败。确需删列时，必须在同一事务里同时执行 `ALTER TABLE udon_session DROP COLUMN created_at` 和 `DELETE FROM udon_migration WHERE name='008-session-created.sql'`。旧标签页不发送活动标记、不续期；旧服务忽略新页面的活动标记。
- **不得混跑共享版本与较旧的可写服务。** 旧后端不能保护共享工作区的生命周期。在退回不含共享的应用前先停写并备份 PostgreSQL；如确需回退，须在停机事务中撤掉全部待接受/已接受授权及共享锚点，保留必要审计记录。重新升级后由所有者重新邀请，不恢复旧 ACL。已有 Wiki 数据时同时遵守上述旧版 WIKI 的写入限制。
- 当前 GitHub Actions 只有 PR 检查，**没有已配置的网页部署按钮**。如需 `workflow_dispatch`，须在默认分支另外配置：仅接受经验证的固定版本、具最小权限的 VM 发布身份、发布串行锁、私有产物校验、迁移与 HTTPS 验证，以及失败后停写/回滚。生产凭据不进入 PR 作业；合并不触发部署。

## 账号与保存行为

- 用户名去掉首尾空白，接受 3–64 个 ASCII 字母、数字、点、下划线或连字符，统一小写且唯一。密码为 8–128 个 Unicode 字符，须含字母、数字和符号，支持粘贴；不截断、不去首尾空白，使用 NFC 规范化。服务器离线拒绝常见密码，并使用随机盐和异步 scrypt 哈希。这不是安全合规认证。
- 自助注册需两次输入相同密码，登录仍只需一次。管理员从 HOME 进入 **User / 用户**，处理注册审批、查看用户名、状态、注册日期及活跃工作区／Track 数；不展示工作区名称或正文。禁用保留数据，但阻止用户访问或登录；重新启用后需重新登录。只有没有数据记录或数据确认为空的普通账号才可删除；含归档工作区或未知格式也不能删。删除须先继续确认，再输入完整用户名。不能通过此处禁用或删除管理员。
- 版本 `003-user-management.sql` 扩展了账号状态约束。若账号快照已经保存侧栏简称，旧版保存流程不会保留该字段；不要直接用旧版覆盖新版快照。账号永久删除不因切换应用版本而恢复。
- 登录有来源及账号限速，API 有来源限速；限速计数保存在单个 Web 进程中，重启后重置。会话存入 PostgreSQL，12 小时到期，退出撤销；页面可见且最近 10 分钟内有键盘、指针、滚轮或输入操作时，剩余不足一半（6 小时）会续期为 12 小时，自登录起最长 7 天，Cookie `Max-Age` 与数据库到期时间一致；空闲标签页的 15 秒会话检查不算活动、不续期。首次打开时读取会话、工作区和首登状态遇到超时、断网或 502/503/504 会按约 1s/3s/7s 自动重试（总时限约 25 秒，只重试 GET），失败后按原因提示网络超时、连接中断或服务器暂不可用。受保护请求重新核验审批状态。HTTPS 使用 `Secure`、`HttpOnly`、`SameSite=Strict` Cookie；写请求还检查同源和当前会话证明。
- 共享无账号目录或公开链接。只有已接受且当前仍获授权的账号能读取；服务端逐模块投影，包含获准的模块正文以及显示所需的工作区身份（名称、Logo），不会自动审查作者手工写入的正文。结构化跨模块引用仅在目标也获准且仍存在时可跳转，不提供被隐藏目标的 ID 或自动引用文字。共享视图不持久保存在浏览器；重新打开、获得焦点、变为可见及可见时每 15 秒复核。被撤销或无法确认权限时清除页面内容，但此前复制或截图的内容不可收回。共享审计只存动作、时间、账号和授权的 ID 及模块位图，不包含账号名、工作区内容或邀请正文，不进入用户导出。
- 托管界面在成功登录或刷新后从 HOME 开始，即使服务器快照记的是工作区页；这一导航不写账号快照、不改变 revision。内容编辑等待服务端确认。网络或数据库出错时，表单草稿留在当前页面，可重试；未确认的写入可单独导出。会话失效会锁住界面，同一账号在本页重新认证后留在原视图并可继续处理草稿；换账号或确认退出会打开新页面、丢弃上一账号的内存。草稿不保存到浏览器，刷新后不保证恢复。
- Story 的手动展开／折叠只改变当前页面中各工作区的浏览状态，按已保存的旧折叠值初始化，不写账号快照或备份。真实内容保存时仍可平移，未处于就地编辑时也可以展开、折叠或缩放；不会并行提交第二次内容修改。
- 所有工作区的数据作为当前账号单条 JSONB 快照（最多 5 MiB）保存。版本比较阻止双设备盲覆盖；出现冲突时，保留未确认副本并刷新读取最新版本，再手动合并。普通导出只含上次服务器确认的数据。**导入**在确认前不写入，成功后只提交一次当前账号快照并增加一次 revision；整库恢复需要另选 **恢复备份** 并确认。备份含明文数据，应妥善保管。

## 可复现的本机验收

使用专用临时 PostgreSQL，不要指向部署库。下例使用 Bash 和 Docker；也可改用已安装的本机 PostgreSQL，创建名称以 `udon_test_` 开头、测试角色可创建 schema 的空库。

```bash
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
docker run --rm -d --name udon-accounts-test -e POSTGRES_PASSWORD \
  -e POSTGRES_DB=udon_test_accounts -p 127.0.0.1:55432:5432 postgres:17
docker exec udon-accounts-test pg_isready -U postgres -d udon_test_accounts
# 等待 pg_isready 返回 accepting connections。
export UDON_TEST_DATABASE_URL="postgresql://postgres:${POSTGRES_PASSWORD}@127.0.0.1:55432/udon_test_accounts"
npm ci
npm run build
npm run test:accounts
UDON_TEST_BROWSER=1 EDGE_PATH=/path/to/chromium npm run test:accounts
UDON_TEST_IMPORT_BROWSER=1 EDGE_PATH=/path/to/chromium node --test --test-name-pattern 'Hosted selective workspace import' tests/accounts.integration.js
UDON_TEST_WIKI_BROWSER=1 EDGE_PATH=/path/to/chromium node --test --test-name-pattern 'Hosted Workspace Story Wiki' tests/accounts.integration.js
UDON_TEST_SHARING_BROWSER=1 EDGE_PATH=/path/to/chromium node --test --test-name-pattern 'Hosted workspace sharing' tests/accounts.integration.js
docker stop udon-accounts-test
unset POSTGRES_PASSWORD UDON_TEST_DATABASE_URL
```

`npm run test:accounts` 在独立随机 schema 中运行真实迁移和 Web 进程，只写虚构数据，并移除测试 schema。浏览器测试另用临时配置文件；Windows 上默认使用 Edge，也可通过 `EDGE_PATH` 指定 Chromium。要手动测试，使用专用测试库配置 `UDON_DATABASE_URL`，将 `UDON_ORIGIN` 设为 `http://127.0.0.1:8787`，并显式设置 `UDON_ALLOW_HTTP_LOOPBACK=1`；运行 `npm run db:migrate`、初始化管理员，再 `npm run hosted`。不要在反代或生产配置中启用此 HTTP 例外。

导入专项验收使用真实 PostgreSQL 和 390px 浏览器。在隔离 schema 中验证数据库拒写（503）和另一设备的版本冲突（409）：按浏览器 PUT 的 requestId 核对状态，确认提示可见且保留确认页、覆盖目标和模块，数据库快照与 revision 不因失败改变，也不影响其他账号。

Hosted API 验证旧浏览器拿到当前 revision 后的完整快照写入仍返回 `409 workspace_conflict`；原快照及 revision 不变，新写端可正常保存、显式清空 Wiki 或删除工作区。WIKI 专项另用真实 PostgreSQL 和 390px 浏览器验证：浏览、折叠及无改动保存不发 PUT；模拟拒写（503）后草稿仍在，重试成功只增加一次 revision；另一设备先写入时返回 409，不覆盖已确认快照。使用两个拥有相同工作区及页面 ID 的虚构账号验证读写隔离。

共享 API 验收使用真实 PostgreSQL 和合成账号，检查两个不同范围的接收人、实时内容、所有者数据隔离、回档限制、逐人撤销及原始响应的跨模块哨兵。可选浏览器回归覆盖同样的两位接收人、左栏颜色与尺寸、只读内容和实时撤销。只验证浏览器端时，在 `npm run build` 后运行 `node tests/browser-customer-sharing.js`：它使用随机回环端口及临时浏览器配置，覆盖延迟响应不能恢复已收窄的查看范围；内存 API 不代替真实数据库验收。
