/** Shared fixtures of the endpoint tests: a published page with a contact Form. */
import type { Page, SurfaceSection } from "@cloudhal/core-contracts";
import type { PublishedNodes } from "../src/index.ts";

export const SITE = "site_forms00001";
export const SNAPSHOT = "snap_forms00001";
export const REF = { nodeId: "page_contact01", surfaceId: "sec_contact001", componentId: "f" };
export const REF_STRING = "page_contact01:sec_contact001:f";

export const contactSection = (extra: object = {}): SurfaceSection =>
  ({
    id: "sec_contact001",
    kind: "surface",
    catalog: "blog@1",
    components: [
      { id: "root", component: "Stack", children: ["intro", "f"] },
      { id: "intro", component: "Text", props: { text: "Write to us." } },
      {
        id: "f",
        component: "Form",
        props: { purpose: "contact", submitLabel: "Send", successMessage: "Thanks.", ...extra },
        children: ["email", "msg", "topics", "size", "day", "ok", "site"],
      },
      {
        id: "email",
        component: "TextField",
        props: { label: "Email", name: "email", kind: "email", required: true },
      },
      { id: "msg", component: "TextArea", props: { label: "Message", name: "message" } },
      {
        id: "topics",
        component: "CheckboxGroup",
        props: {
          label: "Topics",
          name: "topics",
          options: [
            { value: "sales", label: "Sales" },
            { value: "help", label: "Help" },
            { value: "press", label: "Press" },
          ],
        },
      },
      {
        id: "size",
        component: "NumberField",
        props: { label: "Team size", name: "size", min: 1, max: 500 },
      },
      { id: "day", component: "DateField", props: { label: "Day", name: "day" } },
      { id: "ok", component: "Checkbox", props: { label: "Call me", name: "call" } },
      { id: "site", component: "TextField", props: { label: "Site", name: "site", kind: "url" } },
    ],
  }) as unknown as SurfaceSection;

export const contactPage = (over: Partial<Page> = {}): Page =>
  ({
    id: REF.nodeId,
    siteId: SITE,
    locale: "en",
    status: "published",
    title: "Contact",
    sections: [contactSection()],
    ...over,
  }) as unknown as Page;

export const nodes = (page: Page = contactPage()): PublishedNodes => ({
  siteId: SITE,
  snapshotId: SNAPSHOT,
  page: async (id) => (id === page.id ? page : undefined),
  entry: async () => undefined,
  path: () => "/contact",
});
