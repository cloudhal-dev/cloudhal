// cloudhal.dev (ADR-0037, ADR-0039): Starlight over the repo's docs/, served as static assets
// by the `cloudhal-dev` Worker. scripts/postbuild.ts adds the schemas, the Markdown copies,
// llms.txt and the redirects to dist/.
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://cloudhal.dev",
  trailingSlash: "never",
  build: { format: "directory" },
  integrations: [
    starlight({
      title: "Cloudhal",
      logo: { src: "./src/assets/mark.svg", alt: "" },
      description: "Open-source, agent-native site platform.",
      social: [
        { icon: "github", label: "GitHub", href: "https://github.com/cloudhal-dev/cloudhal" },
      ],
      customCss: ["./src/styles/custom.css"],
      head: [
        { tag: "link", attrs: { rel: "icon", href: "/favicon.ico", sizes: "32x32" } },
        { tag: "link", attrs: { rel: "apple-touch-icon", href: "/apple-touch-icon.png" } },
        {
          tag: "link",
          attrs: { rel: "alternate", type: "text/markdown", href: "/llms.txt", title: "llms.txt" },
        },
      ],
      lastUpdated: false,
      sidebar: [
        {
          label: "Start",
          items: [
            { label: "Overview", link: "/docs" },
            { label: "Installation", link: "/docs/start/installation" },
            { label: "Quickstart", link: "/docs/start/quickstart" },
            { label: "Upgrading", link: "/docs/start/upgrading" },
            { label: "Deploy to Cloudflare", link: "/docs/guides/deploy-button" },
            { label: "Playground", link: "https://try.cloudhal.com" },
          ],
        },
        {
          label: "Agents",
          items: [
            { label: "Agents and MCP", link: "/docs/agents" },
            { label: "Connect an agent", link: "/docs/agents/clients" },
            { label: "Docs for agents", link: "/docs/agents/docs-for-agents" },
            { label: "Sites and browser agents", link: "/docs/agents/sites-and-browser-agents" },
          ],
        },
        { label: "Guides", items: [{ autogenerate: { directory: "docs/guides" } }] },
        {
          label: "Contributing",
          collapsed: true,
          items: [
            { label: "How to contribute", link: "/docs/contributing" },
            { label: "Code structure", link: "/docs/engineering/code-structure" },
            { label: "Tracking work", link: "/docs/engineering/tracking-work" },
            { label: "Threat model", link: "/docs/security/threat-model" },
            {
              label: "Studio design",
              collapsed: true,
              items: [{ autogenerate: { directory: "docs/design" } }],
            },
          ],
        },
        {
          label: "Decisions (ADRs)",
          collapsed: true,
          items: [{ autogenerate: { directory: "docs/adr" } }],
        },
        {
          label: "Proposals (RFCs)",
          collapsed: true,
          items: [{ autogenerate: { directory: "docs/rfcs" } }],
        },
        {
          label: "Reference",
          items: [
            { label: "CLI", link: "/docs/reference/cli" },
            { label: "Surface catalog", link: "/docs/reference/catalog" },
            { label: "JSON Schemas v1", link: "/schemas/v1/index.json" },
            { label: "Cloudhal-Fetch", link: "/fetch" },
            { label: "llms.txt", link: "/llms.txt" },
          ],
        },
      ],
    }),
  ],
});
