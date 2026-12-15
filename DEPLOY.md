# 部署指南：不用隧道，让别人随时打开网站和相机 AR

网站现在可以做成**纯静态文件**：不需要电脑一直开着、不需要 Docker、不需要 cloudflared 隧道。放到免费的静态托管上，会得到一个**固定的 https 链接**，别人用手机点开就能用（相机 AR 必须是 https，这些托管都自带）。

没有后端时，网页会在自己里面运行一份「天气模拟器 + 觅食评分」（`webAR/public/js/demoBackend.js`，评分代码直接取自 `ingestion/server.js`），所以图表、场景按钮（Spring/Windy/Shower/Winter）、时间滑块、AR 里的蜜蜂都照常工作；点 **Live** 会直接向 Open-Meteo 要真实天气。About 面板里会标明 "demo data in this page"。

## 第 1 步：生成网站文件夹 `dist/`

压缩包里已经带了做好的 `dist/`，可以直接用。以后改了代码，在项目根目录运行一次（需要 Node.js）：

```bash
node tools/build-static.mjs
```

`dist/` 约 5 MB，里面就是整个网站。

## 第 2 步：选一个托管（三选一）

### A. Cloudflare Pages（最简单，推荐）
1. 登录 Cloudflare 后台 → **Workers & Pages** → **Create** → **Pages** → **Upload assets**（直接上传）。
2. 起个项目名，把 `dist` 文件夹（或它的 zip）拖进去，点 Deploy。
3. 得到 `https://项目名.pages.dev`，永久有效，把链接发给别人即可。
4. 更新：在同一个项目里再上传一次新的 `dist`。（注意：直接上传的项目以后不能改成 Git 自动部署。）

### B. GitHub Pages（改代码后自动更新）
1. 把项目推到 GitHub（免费账号需要仓库是 public）。
2. 仓库 **Settings → Pages → Source** 选 **GitHub Actions**（只做一次）。
3. 每次 push 到 `main`，`.github/workflows/pages.yml` 会自动构建并发布。
4. 链接是 `https://你的用户名.github.io/仓库名/`。

### C. Netlify Drop / Vercel Drop
打开 netlify.com/drop 或 vercel.com/drop，把 `dist` 拖进去即可，同样得到固定 https 链接。

## 什么时候还需要 Docker 全栈
只有要接 **MQTT / 实体设备（传感器、硬件）** 时才需要。那时把 `docker compose up -d --build` 跑在一台一直开机的机器上（云服务器，或家里电脑加 Cloudflare 的「具名隧道」+ 自己的域名，链接就不会变）。网页会自动判断：能连上后端就用后端，连不上就用页面内置的演示后端。

## 让别人看 AR 要注意
- 要对着**实体沙盘**（或它的照片 / 屏幕上的图）才能识别出模型。
- 请用 **Safari（iPhone）/ Chrome（Android）** 打开；微信、QQ 等内置浏览器通常不让用摄像头。
- iPhone 第一次点 "Start Camera AR" 会问「运动与方向」权限，点**允许**，模型就会稳稳固定住；拒绝了也能用，只是更容易轻微抖动。
- 链接后加 `?debug` 可看诊断信息；加 `&gyro=0` 可关闭陀螺仪防抖做对比。
