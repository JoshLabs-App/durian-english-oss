# Durian English 榴莲英语 (open-source snapshot)

A story-driven English learning app: web client, Cloudflare worker, native shells, and content-production tools.

故事驱动的英语学习应用：Web 客户端、Cloudflare Worker、原生壳与内容生产工具。

> This repository is a clean open-source snapshot: **code and empty content
> structure only**, with no commit history. Content data, internal documents
> and credentials are excluded.
>
> 本仓为干净开源快照：**只含代码与空内容结构**，无提交历史；内容数据、内部文档与凭证均已排除。

## Run / 运行

Web: `cd web && npm install && npx vite` (content sync is excluded with the content; `npx vite build` builds the client). Worker: `cd worker && npm install` with your own `wrangler` config. Shells under `shells/`. Lesson/story/audio content packs are loaded at runtime and are not in this repo — see `content/README.md`.

Web：`cd web && npm install && npx vite`（内容同步随内容一并排除；`npx vite build` 构建客户端）。Worker：`cd worker && npm install` 并自备 `wrangler` 配置。原生壳在 `shells/`。课程/故事/音频内容包运行时加载，不在本仓——见 `content/README.md`。

## Content & copyright / 内容与版权

**No lesson, story or audio content is included.** Generated audio, story/lesson texts and brand artwork are excluded; only app code and content tools are open-sourced. Supply your own content packs at runtime.

**本仓不含课程、故事与音频内容。**生成音频、故事/课程文本与品牌美术已排除；开源的只是应用代码与内容工具。运行时请提供你自己的内容包。

## License / 许可证

Code is licensed under **MIT** — see [LICENSE](LICENSE).
代码以 **MIT** 许可证发布，见 [LICENSE](LICENSE)。

## Trademark / 商标

The project name, logos and brand artwork are trademarks of JoshLabs and are
**not** licensed under MIT. Forks must use a different name and branding.
项目名称、标志与品牌美术为 JoshLabs 商标，**不在** MIT 授权范围内；派生项目须改用其他名称与品牌。

## Contributing / Security

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
