/* eslint-disable */
/* biome-ignore-all lint: generated */
/**
 * GENERATED FILE — DO NOT EDIT.
 * Source: packages/core-contracts/schemas/*.schema.json  (run `pnpm gen`)
 */

export const ProjectSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/project.schema.json",
  "title": "Project",
  "description": "Top-level ownership boundary. A project belongs to one owner (human or organisation) and groups one or more sites. In Cloud it maps to a tenant.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "id",
    "name",
    "slug",
    "ownerId",
    "siteIds",
    "rev",
    "createdAt",
    "updatedAt"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "id": {
      "$ref": "#/$defs/Id"
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    },
    "slug": {
      "$ref": "#/$defs/Slug"
    },
    "ownerId": {
      "$ref": "#/$defs/Id"
    },
    "siteIds": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/Id"
      },
      "uniqueItems": true
    },
    "rev": {
      "$ref": "#/$defs/Revision"
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "updatedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "metadata": {
      "$ref": "#/$defs/Metadata"
    }
  },
  "$defs": {
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "Metadata": {
      "type": "object",
      "description": "Free-form string-to-string map for extensions. Keys should be namespaced (e.g. cloudhal.source).",
      "additionalProperties": {
        "type": "string"
      }
    },
    "Revision": {
      "type": "integer",
      "description": "Monotonic per-node revision used for optimistic locking (compare-and-swap on write).",
      "minimum": 0
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Slug": {
      "type": "string",
      "description": "Lower-case URL segment.",
      "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
      "minLength": 1,
      "maxLength": 128
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const SiteSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/site.schema.json",
  "title": "Site",
  "description": "Root node of a Site Graph: one deployable website with its locales, domains, theme and page index. Pages and content entries are separate nodes referenced by id so they can be versioned and locked independently.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "id",
    "projectId",
    "name",
    "slug",
    "defaultLocale",
    "locales",
    "domains",
    "pageIds",
    "theme",
    "rev",
    "createdAt",
    "updatedAt"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "id": {
      "$ref": "#/$defs/Id"
    },
    "projectId": {
      "$ref": "#/$defs/Id"
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    },
    "slug": {
      "$ref": "#/$defs/Slug"
    },
    "defaultLocale": {
      "$ref": "#/$defs/Locale"
    },
    "locales": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/Locale"
      },
      "minItems": 1,
      "uniqueItems": true
    },
    "domains": {
      "type": "array",
      "description": "Hostnames serving this site. Exactly one should be primary: the address canonical links, feeds and previews use. Sites run on their own domains or their Cloudflare account's workers.dev address, never on a Cloudhal domain (ADR-0037).",
      "items": {
        "$ref": "#/$defs/Domain"
      }
    },
    "pageIds": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/Id"
      },
      "uniqueItems": true
    },
    "homePageId": {
      "$ref": "#/$defs/Id"
    },
    "localization": {
      "$ref": "#/$defs/Localization"
    },
    "collections": {
      "type": "object",
      "description": "RFC-0038, RFC-0040: the site's declared collections and their settings, keyed by collection (ContentEntry.collection). A key here declares the collection, even with no settings ({}). A collection with entries but no key is inferred and uses the defaults.",
      "propertyNames": {
        "$ref": "#/$defs/Slug"
      },
      "maxProperties": 50,
      "additionalProperties": {
        "$ref": "#/$defs/CollectionSettings"
      }
    },
    "theme": {
      "$ref": "#/$defs/ThemeRef"
    },
    "design": {
      "$ref": "#/$defs/Design"
    },
    "brand": {
      "$ref": "#/$defs/Brand"
    },
    "chrome": {
      "$ref": "#/$defs/Chrome"
    },
    "forms": {
      "$ref": "#/$defs/FormsSettings",
      "description": "RFC-0053 §5: what readers see around the site's forms. Absent means no notices yet."
    },
    "agents": {
      "$ref": "#/$defs/AgentsSettings",
      "description": "RFC-0056 §3: what the site offers the browser agents its readers use. Absent means the deployment's default (off unless cloudhal.json agents.webmcp says otherwise)."
    },
    "history": {
      "$ref": "#/$defs/HistorySettings",
      "description": "RFC-0059 §4.4: how the site's snapshot history is kept. Only a person with site:settings changes it; an import keeps the target's. Absent means every snapshot keeps its content."
    },
    "timeZone": {
      "$ref": "#/$defs/TimeZone",
      "description": "The site's time zone (RFC-0008): Studio's calendar, schedules entered as wall-clock times and recurring automations use it. Absent means UTC."
    },
    "publishedSnapshotId": {
      "$ref": "#/$defs/Id",
      "description": "Snapshot currently serving production. Rollback = pointing this at an older snapshot."
    },
    "rev": {
      "$ref": "#/$defs/Revision"
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "updatedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "metadata": {
      "$ref": "#/$defs/Metadata"
    }
  },
  "$defs": {
    "Actor": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "kind",
        "id"
      ],
      "properties": {
        "kind": {
          "$ref": "#/$defs/ActorKind"
        },
        "id": {
          "$ref": "#/$defs/Id"
        },
        "name": {
          "type": "string",
          "maxLength": 200
        }
      }
    },
    "ActorKind": {
      "type": "string",
      "description": "Who performed an action. Humans and agents share one actor model so the policy engine treats them uniformly.",
      "enum": [
        "human",
        "agent",
        "system"
      ]
    },
    "AgentsSettings": {
      "type": "object",
      "description": "RFC-0056: browser agents on the site's pages. New sites are created with webmcp on; a site without the setting follows the deployment.",
      "additionalProperties": false,
      "properties": {
        "webmcp": {
          "type": "boolean",
          "description": "RFC-0056 §3, §5: published Forms describe themselves to in-browser agents with WebMCP's declarative attributes, and visitor pages send Permissions-Policy tools=(self) instead of tools=(). The person still reviews and sends every form."
        }
      }
    },
    "Announcement": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "id",
        "text"
      ],
      "properties": {
        "id": {
          "type": "string",
          "pattern": "^[a-z0-9][a-z0-9-]{0,40}$",
          "description": "Change it when the text changes, so readers who dismissed the old one see the new one."
        },
        "text": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "label": {
          "type": "string",
          "minLength": 1,
          "maxLength": 40
        },
        "href": {
          "type": "string",
          "minLength": 1,
          "maxLength": 2048
        },
        "tone": {
          "type": "string",
          "enum": [
            "info",
            "brand",
            "warning"
          ]
        },
        "dismissible": {
          "type": "boolean"
        }
      }
    },
    "BodyBlock": {
      "type": "object",
      "description": "One top-level block of a markdown body in the store's index (RFC-0014 §3). Written by the store only: a client's values are replaced on every write. `by`, `via` and `at` say who last changed the block's content, through which channel and when; they are absent for content written before the index existed.",
      "additionalProperties": false,
      "required": [
        "id",
        "hash"
      ],
      "properties": {
        "id": {
          "type": "string",
          "pattern": "^blk_[0-9A-Za-z]{8,24}$",
          "description": "Stable across writes that keep the block's content or its place among unchanged blocks."
        },
        "hash": {
          "type": "string",
          "pattern": "^[0-9a-f]{64}$",
          "description": "SHA-256 (hex) of the block's markdown without trailing whitespace."
        },
        "by": {
          "$ref": "#/$defs/Actor"
        },
        "via": {
          "type": "string",
          "enum": [
            "studio",
            "mcp",
            "api",
            "import",
            "ai-command",
            "proposal",
            "live"
          ],
          "description": "The channel of that change. `live`: a live room's checkpoint (RFC-0058 §4), with `by` the actor of the block's last step."
        },
        "at": {
          "$ref": "#/$defs/Timestamp"
        }
      }
    },
    "BodyBlocks": {
      "type": "array",
      "description": "A markdown body's block index, in body order (RFC-0014 §3). Absent means not indexed (yet, or an HTML body), never empty.",
      "maxItems": 5000,
      "items": {
        "$ref": "#/$defs/BodyBlock"
      }
    },
    "BodyProfile": {
      "type": "integer",
      "enum": [
        1
      ],
      "description": "The markdown dialect a body follows (RFC-0014 §1): 1 = Cloudhal Markdown v1 (CommonMark + GFM + `asset:` + directives; raw HTML escaped). Set by the store on markdown bodies."
    },
    "Brand": {
      "type": "object",
      "description": "The site's logo and social links (RFC-0025 §1), shared by the header, the footer and SEO.",
      "additionalProperties": false,
      "properties": {
        "logo": {
          "$ref": "#/$defs/ImageRef"
        },
        "logoDark": {
          "$ref": "#/$defs/ImageRef"
        },
        "logoHeight": {
          "type": "string",
          "enum": [
            "s",
            "m",
            "l"
          ]
        },
        "social": {
          "type": "array",
          "maxItems": 8,
          "items": {
            "$ref": "#/$defs/SocialLink"
          }
        }
      }
    },
    "CatalogVersion": {
      "type": "string",
      "description": "RFC-0051 §1: a catalog version, `<major>.<minor>`, compared numerically (1.10 > 1.7). Content without one counts as 1.0.",
      "pattern": "^(0|[1-9][0-9]{0,2})\\.(0|[1-9][0-9]{0,3})$"
    },
    "Chrome": {
      "type": "object",
      "description": "The site's header, footer and bars as data (RFC-0025): enums, menu keys and short texts; the theme renders them with landmarks, focus and contrast guaranteed.",
      "additionalProperties": false,
      "properties": {
        "header": {
          "$ref": "#/$defs/ChromeHeader"
        },
        "footer": {
          "$ref": "#/$defs/ChromeFooter"
        },
        "announcement": {
          "$ref": "#/$defs/Announcement"
        },
        "consent": {
          "$ref": "#/$defs/Consent"
        }
      }
    },
    "ChromeFooter": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "layout": {
          "type": "string",
          "enum": [
            "simple",
            "columns",
            "cta-band",
            "minimal"
          ]
        },
        "surface": {
          "type": "string",
          "enum": [
            "plain",
            "muted",
            "inverse"
          ]
        },
        "tagline": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "columns": {
          "type": "array",
          "maxItems": 5,
          "items": {
            "$ref": "#/$defs/FooterColumn"
          }
        },
        "ctaHeading": {
          "type": "string",
          "minLength": 1,
          "maxLength": 120
        },
        "ctaLabel": {
          "type": "string",
          "minLength": 1,
          "maxLength": 40
        },
        "ctaHref": {
          "type": "string",
          "minLength": 1,
          "maxLength": 2048
        },
        "social": {
          "type": "boolean"
        },
        "copyright": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200,
          "description": "The legal line; {year} and {site} are the only placeholders."
        },
        "legal": {
          "$ref": "#/$defs/Slug",
          "description": "A menu key (RFC-0003)."
        },
        "extras": {
          "type": "array",
          "maxItems": 3,
          "uniqueItems": true,
          "items": {
            "type": "string",
            "enum": [
              "locale",
              "theme-toggle",
              "motion-toggle"
            ]
          }
        },
        "credit": {
          "type": "boolean"
        },
        "region": {
          "$ref": "#/$defs/Section",
          "description": "RFC-0025 §2: one optional surface (kind `surface`) above the footer's columns, built and checked like any surface; the store refuses other section kinds."
        }
      }
    },
    "ChromeHeader": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "layout": {
          "type": "string",
          "enum": [
            "logo-left",
            "logo-left-nav-center",
            "centered",
            "split",
            "minimal"
          ]
        },
        "behavior": {
          "type": "string",
          "enum": [
            "static",
            "sticky",
            "hide-on-scroll",
            "fixed"
          ]
        },
        "shrink": {
          "type": "boolean"
        },
        "overHero": {
          "type": "string",
          "enum": [
            "solid",
            "transparent"
          ]
        },
        "width": {
          "type": "string",
          "enum": [
            "content",
            "wide",
            "full"
          ]
        },
        "surface": {
          "type": "string",
          "enum": [
            "plain",
            "muted",
            "raised",
            "inverse",
            "brand"
          ]
        },
        "mobileStyle": {
          "type": "string",
          "enum": [
            "dropdown",
            "drawer-start",
            "drawer-end",
            "fullscreen"
          ]
        },
        "collapseAt": {
          "type": "string",
          "enum": [
            "sm",
            "md",
            "lg",
            "always"
          ]
        },
        "nav": {
          "$ref": "#/$defs/Slug",
          "description": "A menu key (RFC-0003)."
        },
        "utility": {
          "$ref": "#/$defs/Slug",
          "description": "A menu key (RFC-0003)."
        },
        "actions": {
          "type": "array",
          "maxItems": 3,
          "items": {
            "$ref": "#/$defs/HeaderAction"
          }
        }
      }
    },
    "CollectionExpiry": {
      "type": "object",
      "description": "RFC-0042: a time gate every entry derives from one of its date or datetime fields, checked at render time like Availability.until. A date ends at the start of the next day in the site's time zone.",
      "additionalProperties": false,
      "required": [
        "field",
        "action"
      ],
      "properties": {
        "field": {
          "$ref": "#/$defs/FieldKey"
        },
        "action": {
          "type": "string",
          "description": "unlist: the page stays, the entry leaves listings, feeds, the sitemap and search. hide: every public route answers 404.",
          "enum": [
            "unlist",
            "hide"
          ]
        },
        "afterMinutes": {
          "type": "integer",
          "description": "Grace after the field's instant. Absent: 0.",
          "minimum": 0,
          "maximum": 10080
        }
      }
    },
    "CollectionLabel": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "singular",
        "plural"
      ],
      "properties": {
        "singular": {
          "type": "string",
          "minLength": 1,
          "maxLength": 100
        },
        "plural": {
          "type": "string",
          "minLength": 1,
          "maxLength": 100
        },
        "description": {
          "type": "string",
          "maxLength": 1000
        }
      }
    },
    "CollectionSettings": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "permalink": {
          "type": "string",
          "description": "RFC-0038: where the collection's entries live, as a template with a closed token set. Version 1: one or more fixed lower-case path segments followed by /{slug}, e.g. /blog/{slug}. Absent means /<collection>/{slug}.",
          "pattern": "^(/[a-z0-9]+(-[a-z0-9]+)*)+/\\{slug\\}$"
        },
        "labels": {
          "type": "object",
          "description": "RFC-0040: display names per locale (Studio, agents, themes). Absent or missing a locale: the default locale's, then the key.",
          "propertyNames": {
            "$ref": "#/$defs/Locale"
          },
          "minProperties": 1,
          "additionalProperties": {
            "$ref": "#/$defs/CollectionLabel"
          }
        },
        "icon": {
          "type": "string",
          "description": "RFC-0040: a name from Studio's closed icon set (e.g. calendar, briefcase, users). Unknown names show the default icon. Never a URL or markup.",
          "pattern": "^[a-z0-9]+(-[a-z0-9]+)*$",
          "maxLength": 40
        },
        "feed": {
          "type": "boolean",
          "description": "RFC-0040: entries appear in the site's RSS feeds. Absent: true."
        },
        "sitemap": {
          "type": "boolean",
          "description": "RFC-0040: published entries appear in sitemap.xml. Absent: true."
        },
        "sort": {
          "type": "string",
          "description": "RFC-0040: default order where none is given (Studio's list, entry queries without sort, MCP list_entries). Absent: newest.",
          "enum": [
            "newest",
            "oldest",
            "title"
          ]
        },
        "fields": {
          "type": "array",
          "description": "RFC-0041: the collection's typed custom fields, in form order. Values live in ContentEntry.fields under each key. At most 200 per site and unique keys (checked in code).",
          "minItems": 1,
          "maxItems": 30,
          "items": {
            "$ref": "#/$defs/FieldDefinition"
          }
        },
        "listFields": {
          "type": "array",
          "description": "RFC-0042: fields that listings, queries, Studio columns and MCP may filter and sort by, in column order. Keys of this collection's fields (checked in code).",
          "minItems": 1,
          "maxItems": 4,
          "uniqueItems": true,
          "items": {
            "$ref": "#/$defs/FieldKey"
          }
        },
        "expiry": {
          "$ref": "#/$defs/CollectionExpiry"
        },
        "structuredData": {
          "$ref": "#/$defs/StructuredDataPreset"
        }
      }
    },
    "Consent": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "mode"
      ],
      "properties": {
        "mode": {
          "type": "string",
          "enum": [
            "none",
            "notice",
            "choices"
          ]
        },
        "policy": {
          "$ref": "#/$defs/Path"
        }
      }
    },
    "Design": {
      "type": "object",
      "description": "The site's design rules for people and agents (RFC-0021): Markdown that agents read with the theme's DESIGN.md before they build. Guidance only: it changes neither rendering nor permissions.",
      "additionalProperties": false,
      "required": [
        "markdown"
      ],
      "properties": {
        "markdown": {
          "type": "string",
          "minLength": 1,
          "maxLength": 24000
        }
      }
    },
    "Domain": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "hostname",
        "primary"
      ],
      "properties": {
        "hostname": {
          "type": "string",
          "pattern": "^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$",
          "maxLength": 253
        },
        "primary": {
          "type": "boolean"
        }
      }
    },
    "EntryValueProperty": {
      "type": "string",
      "description": "RFC-0042: entry properties a structured-data property may read.",
      "enum": [
        "title",
        "summary",
        "body",
        "coverImage",
        "url",
        "publishedAt",
        "updatedAt"
      ]
    },
    "FieldCondition": {
      "type": "object",
      "description": "RFC-0042: one condition on a typed field of the listed collection. `value` is read by the field's type: a number, YYYY-MM-DD, an RFC 3339 instant, true/false, an option value, or `now`. `values` only with `in`.",
      "additionalProperties": false,
      "required": [
        "field",
        "op"
      ],
      "properties": {
        "field": {
          "type": "string",
          "description": "A field key (site.schema.json FieldKey's pattern, repeated), or (RFC-0045 step 8c) `<reference>.<field>`: a list field of the entry a listed reference field names, one hop. Where a dotted key is allowed is checked in code.",
          "pattern": "^[a-z][A-Za-z0-9]{0,39}(\\.[a-z][A-Za-z0-9]{0,39})?$"
        },
        "op": {
          "type": "string",
          "enum": [
            "eq",
            "ne",
            "lt",
            "lte",
            "gt",
            "gte",
            "in",
            "set",
            "unset"
          ]
        },
        "value": {
          "type": "string",
          "minLength": 1,
          "maxLength": 100
        },
        "values": {
          "type": "array",
          "minItems": 1,
          "maxItems": 20,
          "uniqueItems": true,
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 100
          }
        }
      }
    },
    "FieldDefinition": {
      "description": "RFC-0041: one typed custom field of a collection, discriminated by `type`.",
      "oneOf": [
        {
          "title": "TextField",
          "type": "object",
          "description": "Plain text: a string of at most maxLength characters.",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels",
            "localized"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "text"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "localized": {
              "type": "boolean",
              "description": "true: each language version has its own value (missing reads the original's); false: only the translation group's original holds it."
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "An entry in review or published needs a value. Absent: false."
            },
            "migration": {
              "$ref": "#/$defs/FieldMigration"
            },
            "maxLength": {
              "type": "integer",
              "description": "Absent: 5000.",
              "minimum": 1,
              "maximum": 5000
            },
            "multiline": {
              "type": "boolean",
              "description": "Line breaks allowed. Absent: false."
            },
            "searchable": {
              "type": "boolean",
              "description": "Its words go into site search. Absent: false."
            }
          }
        },
        {
          "title": "RichTextField",
          "type": "object",
          "description": "Cloudhal Markdown v1 (ADR-0028), at most 50 000 characters.",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels",
            "localized"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "richText"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "localized": {
              "type": "boolean",
              "description": "true: each language version has its own value (missing reads the original's); false: only the translation group's original holds it."
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "An entry in review or published needs a value. Absent: false."
            },
            "migration": {
              "$ref": "#/$defs/FieldMigration"
            },
            "searchable": {
              "type": "boolean",
              "description": "Its words go into site search. Absent: false."
            }
          }
        },
        {
          "title": "NumberField",
          "type": "object",
          "description": "A finite number.",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels",
            "localized"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "number"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "localized": {
              "type": "boolean",
              "description": "true: each language version has its own value (missing reads the original's); false: only the translation group's original holds it."
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "An entry in review or published needs a value. Absent: false."
            },
            "migration": {
              "$ref": "#/$defs/FieldMigration"
            },
            "integer": {
              "type": "boolean",
              "description": "Whole numbers only. Absent: false."
            },
            "minimum": {
              "type": "number"
            },
            "maximum": {
              "type": "number"
            }
          }
        },
        {
          "title": "BooleanField",
          "type": "object",
          "description": "true or false; absent reads as false, so it cannot be required to publish.",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels",
            "localized"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "boolean"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "localized": {
              "type": "boolean",
              "description": "true: each language version has its own value (missing reads the original's); false: only the translation group's original holds it."
            },
            "migration": {
              "$ref": "#/$defs/FieldMigration"
            }
          }
        },
        {
          "title": "DateField",
          "type": "object",
          "description": "A calendar day without a zone (YYYY-MM-DD).",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels",
            "localized"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "date"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "localized": {
              "type": "boolean",
              "description": "true: each language version has its own value (missing reads the original's); false: only the translation group's original holds it."
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "An entry in review or published needs a value. Absent: false."
            },
            "migration": {
              "$ref": "#/$defs/FieldMigration"
            }
          }
        },
        {
          "title": "DateTimeField",
          "type": "object",
          "description": "An instant with the zone it was entered in: {at, timeZone} (RFC-0008 §9.1).",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels",
            "localized"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "datetime"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "localized": {
              "type": "boolean",
              "description": "true: each language version has its own value (missing reads the original's); false: only the translation group's original holds it."
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "An entry in review or published needs a value. Absent: false."
            },
            "migration": {
              "$ref": "#/$defs/FieldMigration"
            }
          }
        },
        {
          "title": "UrlField",
          "type": "object",
          "description": "A link: https, http, mailto, tel, a site-relative path or a #fragment; at most 2048 characters.",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels",
            "localized"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "url"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "localized": {
              "type": "boolean",
              "description": "true: each language version has its own value (missing reads the original's); false: only the translation group's original holds it."
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "An entry in review or published needs a value. Absent: false."
            },
            "migration": {
              "$ref": "#/$defs/FieldMigration"
            }
          }
        },
        {
          "title": "ImageField",
          "type": "object",
          "description": "An image Asset of the same site, by id (asset_…).",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels",
            "localized"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "image"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "localized": {
              "type": "boolean",
              "description": "true: each language version has its own value (missing reads the original's); false: only the translation group's original holds it."
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "An entry in review or published needs a value. Absent: false."
            },
            "migration": {
              "$ref": "#/$defs/FieldMigration"
            }
          }
        },
        {
          "title": "SelectField",
          "type": "object",
          "description": "One of a closed list of options, or several when multiple.",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels",
            "localized",
            "options"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "select"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "localized": {
              "type": "boolean",
              "description": "true: each language version has its own value (missing reads the original's); false: only the translation group's original holds it."
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "An entry in review or published needs a value. Absent: false."
            },
            "migration": {
              "$ref": "#/$defs/FieldMigration"
            },
            "options": {
              "type": "array",
              "minItems": 1,
              "maxItems": 50,
              "items": {
                "$ref": "#/$defs/FieldOption"
              }
            },
            "multiple": {
              "type": "boolean",
              "description": "The value is a list of option values. Absent: false."
            }
          }
        },
        {
          "title": "ReferenceField",
          "type": "object",
          "description": "RFC-0045: entries of other (or this) collections of the same site, by translation group id (entry_…): the id of the group's original, which every language version and edition carries in translation.group.",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels",
            "localized",
            "collections"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "reference"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "localized": {
              "type": "boolean",
              "description": "true: each language version picks its own targets; false: only the translation group's original holds them, and every version resolves them in its own language."
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "An entry in review or published needs at least one target. Absent: false."
            },
            "migration": {
              "$ref": "#/$defs/FieldMigration"
            },
            "collections": {
              "type": "array",
              "description": "The collections a target may belong to: declared collections of this site (checked in code).",
              "minItems": 1,
              "maxItems": 5,
              "uniqueItems": true,
              "items": {
                "$ref": "#/$defs/Slug"
              }
            },
            "multiple": {
              "type": "boolean",
              "description": "The value is an ordered list of targets. Absent: false."
            },
            "maxItems": {
              "type": "integer",
              "description": "With multiple: at most this many targets. Absent: 20.",
              "minimum": 1,
              "maximum": 50
            },
            "where": {
              "type": "array",
              "description": "Only with one target collection: conditions on its list fields that a newly chosen target must meet (no `now`; checked in code). Narrows the picker; not re-checked when the target changes later.",
              "minItems": 1,
              "maxItems": 4,
              "items": {
                "$ref": "#/$defs/FieldCondition"
              }
            }
          }
        },
        {
          "title": "RepeaterField",
          "type": "object",
          "description": "RFC-0045: an ordered list of items, each a flat object of sub-fields. A repeater cannot contain a repeater.",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels",
            "localized",
            "fields"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "repeater"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "localized": {
              "type": "boolean",
              "description": "true: each language version has its own list (missing reads the original's); false: only the original holds the list."
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "An entry in review or published needs at least one item. Absent: false."
            },
            "migration": {
              "$ref": "#/$defs/FieldMigration"
            },
            "fields": {
              "type": "array",
              "description": "The sub-fields of every item, in form order. Unique keys (checked in code).",
              "minItems": 1,
              "maxItems": 10,
              "items": {
                "$ref": "#/$defs/SubFieldDefinition"
              }
            },
            "maxItems": {
              "type": "integer",
              "description": "At most this many items. Absent: 20.",
              "minimum": 1,
              "maximum": 50
            },
            "itemLabel": {
              "$ref": "#/$defs/FieldKey",
              "description": "The text, select or reference sub-field that names an item in Studio and approval prompts. Absent: the first such sub-field."
            }
          }
        }
      ]
    },
    "FieldKey": {
      "type": "string",
      "description": "The field's key in ContentEntry.fields: lower camelCase, a JavaScript identifier. Unique in its collection; built-in entry property names are reserved (checked in code).",
      "pattern": "^[a-z][A-Za-z0-9]{0,39}$"
    },
    "FieldLabel": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "label"
      ],
      "properties": {
        "label": {
          "type": "string",
          "minLength": 1,
          "maxLength": 100
        },
        "help": {
          "type": "string",
          "maxLength": 300
        }
      }
    },
    "FieldLabels": {
      "type": "object",
      "description": "The field's label and help per locale. Missing a locale: the default locale's, then the key.",
      "propertyNames": {
        "$ref": "#/$defs/Locale"
      },
      "minProperties": 1,
      "additionalProperties": {
        "$ref": "#/$defs/FieldLabel"
      }
    },
    "FieldMigration": {
      "type": "object",
      "description": "RFC-0041 §6: present only while a field operation rewrites entries.",
      "additionalProperties": false,
      "required": [
        "id"
      ],
      "properties": {
        "id": {
          "$ref": "#/$defs/Id",
          "description": "The operation's \"before\" snapshot."
        },
        "fromKey": {
          "$ref": "#/$defs/FieldKey"
        },
        "fromType": {
          "type": "string",
          "enum": [
            "text",
            "richText",
            "number",
            "boolean",
            "date",
            "datetime",
            "url",
            "image",
            "select",
            "reference",
            "repeater"
          ]
        },
        "fromLocalized": {
          "type": "boolean"
        },
        "sub": {
          "$ref": "#/$defs/FieldKey",
          "description": "RFC-0045: the repeater's sub-field the operation rewrites (its key once the operation is done); fromKey and fromType then describe the sub-field."
        }
      }
    },
    "FieldOption": {
      "type": "object",
      "description": "One option of a select field. Values are unique in the field (checked in code).",
      "additionalProperties": false,
      "required": [
        "value",
        "labels"
      ],
      "properties": {
        "value": {
          "$ref": "#/$defs/Slug",
          "description": "Stored in entries, never shown."
        },
        "labels": {
          "type": "object",
          "propertyNames": {
            "$ref": "#/$defs/Locale"
          },
          "minProperties": 1,
          "additionalProperties": {
            "type": "string",
            "minLength": 1,
            "maxLength": 100
          }
        }
      }
    },
    "FieldOrder": {
      "type": "object",
      "description": "RFC-0042: order a listing by a number, date or datetime field. Entries without a value sort last.",
      "additionalProperties": false,
      "required": [
        "field",
        "direction"
      ],
      "properties": {
        "field": {
          "type": "string",
          "description": "A field key (site.schema.json FieldKey's pattern, repeated).",
          "pattern": "^[a-z][A-Za-z0-9]{0,39}$"
        },
        "direction": {
          "type": "string",
          "enum": [
            "asc",
            "desc"
          ]
        }
      }
    },
    "FooterColumn": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "heading",
        "menu"
      ],
      "properties": {
        "heading": {
          "type": "string",
          "minLength": 1,
          "maxLength": 60
        },
        "menu": {
          "$ref": "#/$defs/Slug",
          "description": "A menu key (RFC-0003)."
        }
      }
    },
    "FormNotice": {
      "type": "object",
      "description": "Why the site asks and what it does with the answers (RFC-0053 §5). Each submission stores the version its page showed.",
      "additionalProperties": false,
      "required": [
        "version",
        "text"
      ],
      "properties": {
        "version": {
          "type": "integer",
          "minimum": 1,
          "maximum": 1000000,
          "description": "Raised by the store whenever text changes; stored on each submission."
        },
        "text": {
          "type": "object",
          "description": "Why the site asks and what it does with the answers, per locale.",
          "propertyNames": {
            "$ref": "#/$defs/Locale"
          },
          "minProperties": 1,
          "maxProperties": 64,
          "additionalProperties": {
            "type": "string",
            "minLength": 1,
            "maxLength": 600
          }
        }
      }
    },
    "FormsSettings": {
      "type": "object",
      "description": "What readers see around the site's forms (RFC-0053): the notice per purpose, versioned. Operational settings (on/off, limits, retention, notifications, webhooks) are not graph data: they live in form_settings.",
      "additionalProperties": false,
      "properties": {
        "privacy": {
          "$ref": "#/$defs/Path",
          "description": "The privacy page a Form links to when its own privacyHref is the same; shown in Studio."
        },
        "notices": {
          "type": "object",
          "description": "The notice shown above a Form's submit button, per purpose (RFC-0053 §7).",
          "additionalProperties": false,
          "properties": {
            "contact": {
              "$ref": "#/$defs/FormNotice"
            },
            "feedback": {
              "$ref": "#/$defs/FormNotice"
            },
            "quote": {
              "$ref": "#/$defs/FormNotice"
            },
            "rsvp": {
              "$ref": "#/$defs/FormNotice"
            },
            "newsletter": {
              "$ref": "#/$defs/FormNotice"
            }
          }
        }
      }
    },
    "HeaderAction": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "kind"
      ],
      "properties": {
        "kind": {
          "type": "string",
          "enum": [
            "button",
            "search",
            "locale",
            "theme-toggle",
            "motion-toggle"
          ]
        },
        "label": {
          "type": "string",
          "minLength": 1,
          "maxLength": 40
        },
        "href": {
          "type": "string",
          "minLength": 1,
          "maxLength": 2048
        },
        "variant": {
          "type": "string",
          "enum": [
            "primary",
            "secondary"
          ]
        }
      }
    },
    "HistorySettings": {
      "type": "object",
      "description": "RFC-0059: the site's history settings, for people only.",
      "additionalProperties": false,
      "properties": {
        "squash": {
          "$ref": "#/$defs/HistorySquash"
        }
      }
    },
    "HistorySquash": {
      "type": "object",
      "description": "RFC-0059 §4.4: old automatic snapshots of agent edits fold into the last one of their session segment or run. A folded snapshot keeps its header (squashedInto) and gives up its content. Absent means off.",
      "additionalProperties": false,
      "required": [
        "after"
      ],
      "properties": {
        "after": {
          "type": "string",
          "description": "How old a snapshot must be before it can fold: a whole number of days as an ISO 8601 duration, P1D to P999D.",
          "pattern": "^P[1-9][0-9]{0,2}D$"
        }
      }
    },
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "ImageRef": {
      "type": "object",
      "description": "Reference to an image. With `assetId` the image is an Asset node (RFC-0004): the store writes its media URL into `src`, and its size into `width` and `height`, as a fallback for readers that do not resolve assets. Without it, `src` is a relative path or an absolute URL, as before.",
      "additionalProperties": false,
      "required": [
        "src",
        "alt"
      ],
      "properties": {
        "assetId": {
          "$ref": "#/$defs/Id",
          "description": "The Asset node shown (RFC-0004). Renderers that know assets resolve it and ignore `src`."
        },
        "src": {
          "type": "string",
          "minLength": 1,
          "maxLength": 2048
        },
        "alt": {
          "type": "string",
          "maxLength": 500
        },
        "width": {
          "type": "integer",
          "minimum": 1
        },
        "height": {
          "type": "integer",
          "minimum": 1
        }
      }
    },
    "Link": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "label",
        "href"
      ],
      "properties": {
        "label": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "href": {
          "type": "string",
          "minLength": 1,
          "maxLength": 2048
        },
        "external": {
          "type": "boolean"
        }
      }
    },
    "Locale": {
      "type": "string",
      "description": "BCP 47 language tag, e.g. en, tr, en-US.",
      "pattern": "^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$"
    },
    "Localization": {
      "type": "object",
      "description": "How the site serves its locales (RFC-0033 §2). Absent fields mean: prefix-except-default routing, no fallback, no required review, the machine-translation notice until reviewed.",
      "additionalProperties": false,
      "properties": {
        "routing": {
          "type": "string",
          "description": "prefix-except-default: the default locale at the root, the others under /<locale>/. prefix-all: every locale prefixed, / is a language chooser (x-default).",
          "enum": [
            "prefix-except-default",
            "prefix-all"
          ]
        },
        "domains": {
          "type": "object",
          "description": "Optional hostname per locale; that locale is then served at the host's root.",
          "propertyNames": {
            "$ref": "#/$defs/Locale"
          },
          "additionalProperties": {
            "type": "string",
            "pattern": "^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$",
            "maxLength": 253
          }
        },
        "fallback": {
          "type": "string",
          "description": "none: a missing translation is not found. default-with-notice: the default locale's page is served with a notice and noindex.",
          "enum": [
            "none",
            "default-with-notice"
          ]
        },
        "review": {
          "type": "object",
          "description": "Collections whose machine translations need a person's review before they publish ('pages' stands for pages).",
          "additionalProperties": false,
          "properties": {
            "required": {
              "type": "array",
              "items": {
                "type": "string",
                "minLength": 1,
                "maxLength": 100
              },
              "uniqueItems": true
            }
          }
        },
        "label": {
          "type": "string",
          "description": "When readers see the machine-translation notice: unreviewed (until a person reviews) or always.",
          "enum": [
            "unreviewed",
            "always"
          ]
        }
      }
    },
    "Metadata": {
      "type": "object",
      "description": "Free-form string-to-string map for extensions. Keys should be namespaced (e.g. cloudhal.source).",
      "additionalProperties": {
        "type": "string"
      }
    },
    "Path": {
      "type": "string",
      "description": "Absolute URL path of a route the site owns: starts with '/', lower-case slug segments, no trailing slash except root.",
      "pattern": "^/(?:[a-z0-9]+(?:-[a-z0-9]+)*(?:/[a-z0-9]+(?:-[a-z0-9]+)*)*)?$",
      "maxLength": 1024
    },
    "ReferenceValueProperty": {
      "type": "string",
      "description": "RFC-0045 step 8b: card properties of a referenced entry a structured-data property may read.",
      "enum": [
        "title",
        "url",
        "summary"
      ]
    },
    "Revision": {
      "type": "integer",
      "description": "Monotonic per-node revision used for optimistic locking (compare-and-swap on write).",
      "minimum": 0
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Section": {
      "title": "Section",
      "description": "A block inside a page, discriminated by `kind`. Variants are written inline (not via $ref) and `kind` is a single-value string enum so that TypeScript gets a literal union and Rust gets a serde internally-tagged enum.",
      "oneOf": [
        {
          "type": "object",
          "title": "HeroSection",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "heading"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "hero"
              ]
            },
            "heading": {
              "type": "string",
              "minLength": 1,
              "maxLength": 300
            },
            "subheading": {
              "type": "string",
              "maxLength": 1000
            },
            "image": {
              "$ref": "#/$defs/ImageRef"
            },
            "cta": {
              "$ref": "#/$defs/Link"
            }
          }
        },
        {
          "type": "object",
          "title": "RichTextSection",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "format",
            "body"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "richText"
              ]
            },
            "format": {
              "type": "string",
              "enum": [
                "markdown",
                "html"
              ]
            },
            "body": {
              "type": "string",
              "maxLength": 200000
            },
            "profile": {
              "$ref": "#/$defs/BodyProfile"
            },
            "blocks": {
              "$ref": "#/$defs/BodyBlocks"
            }
          }
        },
        {
          "type": "object",
          "title": "ImageSection",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "image"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "image"
              ]
            },
            "image": {
              "$ref": "#/$defs/ImageRef"
            },
            "caption": {
              "type": "string",
              "maxLength": 1000
            }
          }
        },
        {
          "type": "object",
          "title": "ContentListSection",
          "description": "Renders the newest entries of a content collection (e.g. blog posts).",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "collection",
            "limit",
            "sort"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "contentList"
              ]
            },
            "collection": {
              "$ref": "#/$defs/Slug"
            },
            "limit": {
              "type": "integer",
              "minimum": 1,
              "maximum": 100
            },
            "sort": {
              "type": "string",
              "enum": [
                "newest",
                "oldest",
                "title"
              ]
            },
            "filter": {
              "type": "string",
              "description": "Filter expression over term assignments (RFC-0002), e.g. 'category:news+tag:ai' or 'category:news>*'.",
              "minLength": 1,
              "maxLength": 512
            },
            "where": {
              "type": "array",
              "description": "RFC-0042: conditions on the collection's list fields, ANDed.",
              "minItems": 1,
              "maxItems": 4,
              "items": {
                "$ref": "#/$defs/FieldCondition"
              }
            },
            "orderBy": {
              "$ref": "#/$defs/FieldOrder"
            }
          }
        },
        {
          "type": "object",
          "title": "ComponentSection",
          "description": "A typed block from the block registry (RFC-0015): `type` names a registered block type (one global namespace of English names), `props` follow that type's props schema, which the store validates.",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "type",
            "props"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "component"
              ]
            },
            "type": {
              "type": "string",
              "pattern": "^[a-z][a-z0-9-]{1,40}$"
            },
            "catalogVersion": {
              "$ref": "#/$defs/CatalogVersion",
              "description": "RFC-0051 §5: the catalog version the section was last written against, stamped by the store on a changed section (built-in block types only). Writers' values are ignored; push and import keep them."
            },
            "props": {
              "type": "object",
              "description": "Validated against the type's props schema by the store, not by this contract.",
              "additionalProperties": true
            }
          }
        },
        {
          "type": "object",
          "title": "SurfaceSection",
          "description": "A generative UI surface (RFC-0020): a flat list of catalog components with a `root`, plus a data model their props may bind to. Written and streamed by agents as data, never code; the store checks the tree, the catalog and the limits.",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "catalog",
            "components"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "surface"
              ]
            },
            "catalog": {
              "type": "string",
              "description": "The catalog the surface was written for: `<theme>@<major>` (RFC-0018 manifest).",
              "pattern": "^[a-z][a-z0-9-]{0,40}@[0-9]{1,4}$"
            },
            "catalogVersion": {
              "$ref": "#/$defs/CatalogVersion",
              "description": "RFC-0051 §5: the catalog version the surface was last written against, stamped by the store on a changed section. Writers' values are ignored; push and import keep them. Read-time migrations run from it."
            },
            "components": {
              "type": "array",
              "minItems": 1,
              "maxItems": 200,
              "items": {
                "$ref": "#/$defs/SurfaceComponent"
              }
            },
            "data": {
              "type": "object",
              "description": "The surface's data model: JSON its components bind to with `{path}` (at most 64 KB serialized; the store enforces the size).",
              "additionalProperties": true
            }
          }
        }
      ]
    },
    "SiteValueProperty": {
      "type": "string",
      "description": "RFC-0042: site properties a structured-data property may read.",
      "enum": [
        "name",
        "url",
        "logo"
      ]
    },
    "Slug": {
      "type": "string",
      "description": "Lower-case URL segment.",
      "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
      "minLength": 1,
      "maxLength": 128
    },
    "SocialLink": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "network",
        "href"
      ],
      "properties": {
        "network": {
          "type": "string",
          "enum": [
            "x",
            "bluesky",
            "mastodon",
            "github",
            "linkedin",
            "instagram",
            "facebook",
            "youtube",
            "tiktok",
            "threads",
            "rss",
            "email"
          ]
        },
        "href": {
          "type": "string",
          "minLength": 1,
          "maxLength": 2048
        }
      }
    },
    "StructuredDataPreset": {
      "type": "object",
      "description": "RFC-0042: the JSON-LD type an entry page emits in place of BlogPosting, with its properties mapped to value sources. Paths, fitting field types and required properties are a closed table in code (@cloudhal/core-ts/structured-data).",
      "additionalProperties": false,
      "required": [
        "type",
        "properties"
      ],
      "properties": {
        "type": {
          "type": "string",
          "enum": [
            "Event",
            "JobPosting",
            "Product",
            "Recipe"
          ]
        },
        "properties": {
          "type": "object",
          "description": "Keyed by property path, e.g. startDate or location.address.addressLocality.",
          "propertyNames": {
            "type": "string",
            "pattern": "^[a-z][A-Za-z]{0,39}(\\.[a-z][A-Za-z]{0,39}){0,2}$"
          },
          "minProperties": 1,
          "maxProperties": 40,
          "additionalProperties": {
            "$ref": "#/$defs/StructuredDataSource"
          }
        }
      }
    },
    "StructuredDataSource": {
      "description": "RFC-0042: where one JSON-LD property's value comes from, discriminated by `kind`.",
      "oneOf": [
        {
          "title": "FieldValueSource",
          "type": "object",
          "description": "A typed field of this collection, converted by its type.",
          "additionalProperties": false,
          "required": [
            "kind",
            "field"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "field"
              ]
            },
            "field": {
              "$ref": "#/$defs/FieldKey"
            }
          }
        },
        {
          "title": "EntryValueSource",
          "type": "object",
          "description": "A built-in property of the entry.",
          "additionalProperties": false,
          "required": [
            "kind",
            "property"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "entry"
              ]
            },
            "property": {
              "$ref": "#/$defs/EntryValueProperty"
            }
          }
        },
        {
          "title": "SiteValueSource",
          "type": "object",
          "description": "A property of the site.",
          "additionalProperties": false,
          "required": [
            "kind",
            "property"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "site"
              ]
            },
            "property": {
              "$ref": "#/$defs/SiteValueProperty"
            }
          }
        },
        {
          "title": "ConstantValueSource",
          "type": "object",
          "description": "A plain-text constant: no control characters, no markup meaning; vocabulary-checked on enum paths (in code).",
          "additionalProperties": false,
          "required": [
            "kind",
            "value"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "constant"
              ]
            },
            "value": {
              "type": "string",
              "minLength": 1,
              "maxLength": 200,
              "pattern": "^[^\\x00-\\x1F\\x7F]+$"
            }
          }
        },
        {
          "title": "ReferenceValueSource",
          "type": "object",
          "description": "RFC-0045 step 8b: the entry a single reference field (one target collection) names, as the view picks its member: a card property, or one of the target collection's fields. Exactly one of property and targetField (in code).",
          "additionalProperties": false,
          "required": [
            "kind",
            "field"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "reference"
              ]
            },
            "field": {
              "$ref": "#/$defs/FieldKey"
            },
            "property": {
              "$ref": "#/$defs/ReferenceValueProperty"
            },
            "targetField": {
              "$ref": "#/$defs/FieldKey"
            }
          }
        }
      ]
    },
    "SubFieldDefinition": {
      "description": "RFC-0045: one sub-field of a repeater item, discriminated by `type`. Only types whose value is a scalar: no datetime, no multiple select or reference, no repeater. No localized and no migration: the repeater's apply.",
      "oneOf": [
        {
          "title": "TextSubField",
          "type": "object",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "text"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "Every item of an entry in review or published needs a value. Absent: false."
            },
            "maxLength": {
              "type": "integer",
              "description": "Absent: 5000.",
              "minimum": 1,
              "maximum": 5000
            },
            "multiline": {
              "type": "boolean",
              "description": "Line breaks allowed. Absent: false."
            }
          }
        },
        {
          "title": "RichTextSubField",
          "type": "object",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "richText"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "Every item of an entry in review or published needs a value. Absent: false."
            }
          }
        },
        {
          "title": "NumberSubField",
          "type": "object",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "number"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "Every item of an entry in review or published needs a value. Absent: false."
            },
            "integer": {
              "type": "boolean",
              "description": "Whole numbers only. Absent: false."
            },
            "minimum": {
              "type": "number"
            },
            "maximum": {
              "type": "number"
            }
          }
        },
        {
          "title": "BooleanSubField",
          "type": "object",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "boolean"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            }
          }
        },
        {
          "title": "DateSubField",
          "type": "object",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "date"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "Every item of an entry in review or published needs a value. Absent: false."
            }
          }
        },
        {
          "title": "UrlSubField",
          "type": "object",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "url"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "Every item of an entry in review or published needs a value. Absent: false."
            }
          }
        },
        {
          "title": "ImageSubField",
          "type": "object",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "image"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "Every item of an entry in review or published needs a value. Absent: false."
            }
          }
        },
        {
          "title": "SelectSubField",
          "type": "object",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels",
            "options"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "select"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "Every item of an entry in review or published needs a value. Absent: false."
            },
            "options": {
              "type": "array",
              "minItems": 1,
              "maxItems": 50,
              "items": {
                "$ref": "#/$defs/FieldOption"
              }
            }
          }
        },
        {
          "title": "ReferenceSubField",
          "type": "object",
          "additionalProperties": false,
          "required": [
            "key",
            "type",
            "labels",
            "collections"
          ],
          "properties": {
            "key": {
              "$ref": "#/$defs/FieldKey"
            },
            "type": {
              "type": "string",
              "enum": [
                "reference"
              ]
            },
            "labels": {
              "$ref": "#/$defs/FieldLabels"
            },
            "requiredToPublish": {
              "type": "boolean",
              "description": "Every item of an entry in review or published needs a value. Absent: false."
            },
            "collections": {
              "type": "array",
              "description": "The collections a target may belong to (checked in code).",
              "minItems": 1,
              "maxItems": 5,
              "uniqueItems": true,
              "items": {
                "$ref": "#/$defs/Slug"
              }
            }
          }
        }
      ]
    },
    "SurfaceComponent": {
      "type": "object",
      "description": "One element of a generative UI surface (RFC-0020 §1), in a flat list: `component` names a catalog entry (a PascalCase built-in primitive such as `Stack`, or a registry block type such as `callout`), `children` refer to other ids of the same surface, and `props` follow the entry's schema, which the store checks. Field names follow A2UI v0.9.",
      "additionalProperties": false,
      "required": [
        "id",
        "component"
      ],
      "properties": {
        "id": {
          "$ref": "#/$defs/SurfaceComponentId"
        },
        "component": {
          "type": "string",
          "pattern": "^(?:[A-Z][A-Za-z0-9]{1,40}|[a-z][a-z0-9-]{1,40})$"
        },
        "children": {
          "type": "array",
          "maxItems": 200,
          "items": {
            "$ref": "#/$defs/SurfaceComponentId"
          }
        },
        "props": {
          "type": "object",
          "description": "Literal values, `{path}` bindings into the surface's data, or `{call}` named functions; validated by the store against the catalog, not by this contract.",
          "additionalProperties": true
        },
        "visible": {
          "type": "object",
          "description": "A visibility condition over the surface's data (`eq`, `ne`, `gt`, `lt`, `and`, `or`, `not`); validated by the store.",
          "additionalProperties": true
        },
        "motion": {
          "type": "object",
          "description": "Motion presets for this component (RFC-0024 §2): `reveal`, `hover`, `speed`, `delay`, `stagger`, `replay` and later `scroll`, `loop`; enums and clamped numbers only, validated by the store against the catalog. The renderer turns them into CSS; agents never write CSS.",
          "additionalProperties": true
        }
      }
    },
    "SurfaceComponentId": {
      "type": "string",
      "description": "A component's id, unique within its surface; `root` is the tree's root (RFC-0020 §1).",
      "pattern": "^[a-z][a-z0-9-]{0,40}$"
    },
    "ThemeRef": {
      "type": "object",
      "description": "Theme (a.k.a. Experience) applied by the renderer. Config is theme-defined and validated by the theme's own schema, not here.",
      "additionalProperties": false,
      "required": [
        "name"
      ],
      "properties": {
        "name": {
          "$ref": "#/$defs/Slug"
        },
        "version": {
          "type": "string",
          "maxLength": 64
        },
        "config": {
          "type": "object",
          "additionalProperties": true
        }
      }
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    },
    "TimeZone": {
      "type": "string",
      "description": "IANA time zone name from the tz database (RFC-0008), e.g. Europe/Istanbul, America/Argentina/Buenos_Aires, Etc/GMT+3 or UTC. Wall-clock times a person enters are kept with their zone, so the instant is recomputed when governments change the rules. The pattern bounds the shape only; writers also check the name against the runtime's Intl zone list.",
      "pattern": "^(?:UTC|[A-Z][A-Za-z_-]+(?:/[A-Za-z0-9_+-]+){1,2})$",
      "maxLength": 64
    }
  }
} as const;

export const PageSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/page.schema.json",
  "title": "Page",
  "description": "A routable page of a site: a path, editorial status and an ordered list of sections. Sections are embedded (not separate nodes) so a page is the unit of locking, snapshotting and diffing.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "id",
    "siteId",
    "path",
    "title",
    "locale",
    "status",
    "sections",
    "rev",
    "createdAt",
    "updatedAt"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "id": {
      "$ref": "#/$defs/Id"
    },
    "siteId": {
      "$ref": "#/$defs/Id"
    },
    "path": {
      "type": "string",
      "description": "Absolute URL path, starting with '/', no trailing slash except root.",
      "pattern": "^/(?:[a-z0-9]+(?:-[a-z0-9]+)*(?:/[a-z0-9]+(?:-[a-z0-9]+)*)*)?$",
      "maxLength": 1024
    },
    "title": {
      "type": "string",
      "minLength": 1,
      "maxLength": 300
    },
    "locale": {
      "$ref": "#/$defs/Locale"
    },
    "status": {
      "$ref": "#/$defs/PublishStatus"
    },
    "sections": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/Section"
      }
    },
    "seo": {
      "$ref": "#/$defs/Seo"
    },
    "availability": {
      "$ref": "#/$defs/Availability"
    },
    "chrome": {
      "type": "object",
      "description": "This page's own header and footer (RFC-0025 §1): a landing page without the menu, a checkout without the footer.",
      "additionalProperties": false,
      "properties": {
        "header": {
          "type": "string",
          "enum": [
            "default",
            "transparent",
            "hidden"
          ]
        },
        "footer": {
          "type": "string",
          "enum": [
            "default",
            "minimal",
            "hidden"
          ]
        }
      }
    },
    "motion": {
      "$ref": "#/$defs/MotionLevel",
      "description": "Overrides the site's motion level for this page, up or down (RFC-0024 §1); absent follows the site."
    },
    "rev": {
      "$ref": "#/$defs/Revision"
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "updatedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "translation": {
      "$ref": "#/$defs/Translation"
    },
    "metadata": {
      "$ref": "#/$defs/Metadata"
    }
  },
  "$defs": {
    "Actor": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "kind",
        "id"
      ],
      "properties": {
        "kind": {
          "$ref": "#/$defs/ActorKind"
        },
        "id": {
          "$ref": "#/$defs/Id"
        },
        "name": {
          "type": "string",
          "maxLength": 200
        }
      }
    },
    "ActorKind": {
      "type": "string",
      "description": "Who performed an action. Humans and agents share one actor model so the policy engine treats them uniformly.",
      "enum": [
        "human",
        "agent",
        "system"
      ]
    },
    "Availability": {
      "type": "object",
      "description": "Time gates of a page or content entry (RFC-0008): the published site shows the node only from `from` (inclusive: an embargo) until `until` (exclusive: an expiry), checked at render time, so the gates hold even when no scheduler runs. Before `from` and from `until` on, the node is absent from every public route, list, feed, sitemap and search output; previews still show it. At least one gate; writers check that `from` is before `until`.",
      "additionalProperties": false,
      "minProperties": 1,
      "properties": {
        "from": {
          "$ref": "#/$defs/Timestamp"
        },
        "until": {
          "$ref": "#/$defs/Timestamp"
        }
      }
    },
    "BodyBlock": {
      "type": "object",
      "description": "One top-level block of a markdown body in the store's index (RFC-0014 §3). Written by the store only: a client's values are replaced on every write. `by`, `via` and `at` say who last changed the block's content, through which channel and when; they are absent for content written before the index existed.",
      "additionalProperties": false,
      "required": [
        "id",
        "hash"
      ],
      "properties": {
        "id": {
          "type": "string",
          "pattern": "^blk_[0-9A-Za-z]{8,24}$",
          "description": "Stable across writes that keep the block's content or its place among unchanged blocks."
        },
        "hash": {
          "type": "string",
          "pattern": "^[0-9a-f]{64}$",
          "description": "SHA-256 (hex) of the block's markdown without trailing whitespace."
        },
        "by": {
          "$ref": "#/$defs/Actor"
        },
        "via": {
          "type": "string",
          "enum": [
            "studio",
            "mcp",
            "api",
            "import",
            "ai-command",
            "proposal",
            "live"
          ],
          "description": "The channel of that change. `live`: a live room's checkpoint (RFC-0058 §4), with `by` the actor of the block's last step."
        },
        "at": {
          "$ref": "#/$defs/Timestamp"
        }
      }
    },
    "BodyBlocks": {
      "type": "array",
      "description": "A markdown body's block index, in body order (RFC-0014 §3). Absent means not indexed (yet, or an HTML body), never empty.",
      "maxItems": 5000,
      "items": {
        "$ref": "#/$defs/BodyBlock"
      }
    },
    "BodyProfile": {
      "type": "integer",
      "enum": [
        1
      ],
      "description": "The markdown dialect a body follows (RFC-0014 §1): 1 = Cloudhal Markdown v1 (CommonMark + GFM + `asset:` + directives; raw HTML escaped). Set by the store on markdown bodies."
    },
    "CatalogVersion": {
      "type": "string",
      "description": "RFC-0051 §1: a catalog version, `<major>.<minor>`, compared numerically (1.10 > 1.7). Content without one counts as 1.0.",
      "pattern": "^(0|[1-9][0-9]{0,2})\\.(0|[1-9][0-9]{0,3})$"
    },
    "FieldCondition": {
      "type": "object",
      "description": "RFC-0042: one condition on a typed field of the listed collection. `value` is read by the field's type: a number, YYYY-MM-DD, an RFC 3339 instant, true/false, an option value, or `now`. `values` only with `in`.",
      "additionalProperties": false,
      "required": [
        "field",
        "op"
      ],
      "properties": {
        "field": {
          "type": "string",
          "description": "A field key (site.schema.json FieldKey's pattern, repeated), or (RFC-0045 step 8c) `<reference>.<field>`: a list field of the entry a listed reference field names, one hop. Where a dotted key is allowed is checked in code.",
          "pattern": "^[a-z][A-Za-z0-9]{0,39}(\\.[a-z][A-Za-z0-9]{0,39})?$"
        },
        "op": {
          "type": "string",
          "enum": [
            "eq",
            "ne",
            "lt",
            "lte",
            "gt",
            "gte",
            "in",
            "set",
            "unset"
          ]
        },
        "value": {
          "type": "string",
          "minLength": 1,
          "maxLength": 100
        },
        "values": {
          "type": "array",
          "minItems": 1,
          "maxItems": 20,
          "uniqueItems": true,
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 100
          }
        }
      }
    },
    "FieldOrder": {
      "type": "object",
      "description": "RFC-0042: order a listing by a number, date or datetime field. Entries without a value sort last.",
      "additionalProperties": false,
      "required": [
        "field",
        "direction"
      ],
      "properties": {
        "field": {
          "type": "string",
          "description": "A field key (site.schema.json FieldKey's pattern, repeated).",
          "pattern": "^[a-z][A-Za-z0-9]{0,39}$"
        },
        "direction": {
          "type": "string",
          "enum": [
            "asc",
            "desc"
          ]
        }
      }
    },
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "ImageRef": {
      "type": "object",
      "description": "Reference to an image. With `assetId` the image is an Asset node (RFC-0004): the store writes its media URL into `src`, and its size into `width` and `height`, as a fallback for readers that do not resolve assets. Without it, `src` is a relative path or an absolute URL, as before.",
      "additionalProperties": false,
      "required": [
        "src",
        "alt"
      ],
      "properties": {
        "assetId": {
          "$ref": "#/$defs/Id",
          "description": "The Asset node shown (RFC-0004). Renderers that know assets resolve it and ignore `src`."
        },
        "src": {
          "type": "string",
          "minLength": 1,
          "maxLength": 2048
        },
        "alt": {
          "type": "string",
          "maxLength": 500
        },
        "width": {
          "type": "integer",
          "minimum": 1
        },
        "height": {
          "type": "integer",
          "minimum": 1
        }
      }
    },
    "Link": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "label",
        "href"
      ],
      "properties": {
        "label": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "href": {
          "type": "string",
          "minLength": 1,
          "maxLength": 2048
        },
        "external": {
          "type": "boolean"
        }
      }
    },
    "Locale": {
      "type": "string",
      "description": "BCP 47 language tag, e.g. en, tr, en-US.",
      "pattern": "^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$"
    },
    "Metadata": {
      "type": "object",
      "description": "Free-form string-to-string map for extensions. Keys should be namespaced (e.g. cloudhal.source).",
      "additionalProperties": {
        "type": "string"
      }
    },
    "MotionLevel": {
      "type": "string",
      "description": "How much a page may move (RFC-0024 §1); the reader's reduced-motion preference and pause control can only lower it.",
      "enum": [
        "none",
        "subtle",
        "standard",
        "expressive"
      ]
    },
    "PublishStatus": {
      "type": "string",
      "description": "Editorial lifecycle of a page or content entry.",
      "enum": [
        "draft",
        "review",
        "published",
        "archived"
      ]
    },
    "Revision": {
      "type": "integer",
      "description": "Monotonic per-node revision used for optimistic locking (compare-and-swap on write).",
      "minimum": 0
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Section": {
      "title": "Section",
      "description": "A block inside a page, discriminated by `kind`. Variants are written inline (not via $ref) and `kind` is a single-value string enum so that TypeScript gets a literal union and Rust gets a serde internally-tagged enum.",
      "oneOf": [
        {
          "type": "object",
          "title": "HeroSection",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "heading"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "hero"
              ]
            },
            "heading": {
              "type": "string",
              "minLength": 1,
              "maxLength": 300
            },
            "subheading": {
              "type": "string",
              "maxLength": 1000
            },
            "image": {
              "$ref": "#/$defs/ImageRef"
            },
            "cta": {
              "$ref": "#/$defs/Link"
            }
          }
        },
        {
          "type": "object",
          "title": "RichTextSection",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "format",
            "body"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "richText"
              ]
            },
            "format": {
              "type": "string",
              "enum": [
                "markdown",
                "html"
              ]
            },
            "body": {
              "type": "string",
              "maxLength": 200000
            },
            "profile": {
              "$ref": "#/$defs/BodyProfile"
            },
            "blocks": {
              "$ref": "#/$defs/BodyBlocks"
            }
          }
        },
        {
          "type": "object",
          "title": "ImageSection",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "image"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "image"
              ]
            },
            "image": {
              "$ref": "#/$defs/ImageRef"
            },
            "caption": {
              "type": "string",
              "maxLength": 1000
            }
          }
        },
        {
          "type": "object",
          "title": "ContentListSection",
          "description": "Renders the newest entries of a content collection (e.g. blog posts).",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "collection",
            "limit",
            "sort"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "contentList"
              ]
            },
            "collection": {
              "$ref": "#/$defs/Slug"
            },
            "limit": {
              "type": "integer",
              "minimum": 1,
              "maximum": 100
            },
            "sort": {
              "type": "string",
              "enum": [
                "newest",
                "oldest",
                "title"
              ]
            },
            "filter": {
              "type": "string",
              "description": "Filter expression over term assignments (RFC-0002), e.g. 'category:news+tag:ai' or 'category:news>*'.",
              "minLength": 1,
              "maxLength": 512
            },
            "where": {
              "type": "array",
              "description": "RFC-0042: conditions on the collection's list fields, ANDed.",
              "minItems": 1,
              "maxItems": 4,
              "items": {
                "$ref": "#/$defs/FieldCondition"
              }
            },
            "orderBy": {
              "$ref": "#/$defs/FieldOrder"
            }
          }
        },
        {
          "type": "object",
          "title": "ComponentSection",
          "description": "A typed block from the block registry (RFC-0015): `type` names a registered block type (one global namespace of English names), `props` follow that type's props schema, which the store validates.",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "type",
            "props"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "component"
              ]
            },
            "type": {
              "type": "string",
              "pattern": "^[a-z][a-z0-9-]{1,40}$"
            },
            "catalogVersion": {
              "$ref": "#/$defs/CatalogVersion",
              "description": "RFC-0051 §5: the catalog version the section was last written against, stamped by the store on a changed section (built-in block types only). Writers' values are ignored; push and import keep them."
            },
            "props": {
              "type": "object",
              "description": "Validated against the type's props schema by the store, not by this contract.",
              "additionalProperties": true
            }
          }
        },
        {
          "type": "object",
          "title": "SurfaceSection",
          "description": "A generative UI surface (RFC-0020): a flat list of catalog components with a `root`, plus a data model their props may bind to. Written and streamed by agents as data, never code; the store checks the tree, the catalog and the limits.",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "catalog",
            "components"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "surface"
              ]
            },
            "catalog": {
              "type": "string",
              "description": "The catalog the surface was written for: `<theme>@<major>` (RFC-0018 manifest).",
              "pattern": "^[a-z][a-z0-9-]{0,40}@[0-9]{1,4}$"
            },
            "catalogVersion": {
              "$ref": "#/$defs/CatalogVersion",
              "description": "RFC-0051 §5: the catalog version the surface was last written against, stamped by the store on a changed section. Writers' values are ignored; push and import keep them. Read-time migrations run from it."
            },
            "components": {
              "type": "array",
              "minItems": 1,
              "maxItems": 200,
              "items": {
                "$ref": "#/$defs/SurfaceComponent"
              }
            },
            "data": {
              "type": "object",
              "description": "The surface's data model: JSON its components bind to with `{path}` (at most 64 KB serialized; the store enforces the size).",
              "additionalProperties": true
            }
          }
        }
      ]
    },
    "Seo": {
      "type": "object",
      "description": "Search and social metadata of a routable node (page, term archive).",
      "additionalProperties": false,
      "properties": {
        "title": {
          "type": "string",
          "maxLength": 300
        },
        "description": {
          "type": "string",
          "maxLength": 500
        },
        "noindex": {
          "type": "boolean"
        },
        "canonical": {
          "type": "string",
          "maxLength": 2048
        },
        "ogImage": {
          "$ref": "#/$defs/ImageRef"
        }
      }
    },
    "Slug": {
      "type": "string",
      "description": "Lower-case URL segment.",
      "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
      "minLength": 1,
      "maxLength": 128
    },
    "SurfaceComponent": {
      "type": "object",
      "description": "One element of a generative UI surface (RFC-0020 §1), in a flat list: `component` names a catalog entry (a PascalCase built-in primitive such as `Stack`, or a registry block type such as `callout`), `children` refer to other ids of the same surface, and `props` follow the entry's schema, which the store checks. Field names follow A2UI v0.9.",
      "additionalProperties": false,
      "required": [
        "id",
        "component"
      ],
      "properties": {
        "id": {
          "$ref": "#/$defs/SurfaceComponentId"
        },
        "component": {
          "type": "string",
          "pattern": "^(?:[A-Z][A-Za-z0-9]{1,40}|[a-z][a-z0-9-]{1,40})$"
        },
        "children": {
          "type": "array",
          "maxItems": 200,
          "items": {
            "$ref": "#/$defs/SurfaceComponentId"
          }
        },
        "props": {
          "type": "object",
          "description": "Literal values, `{path}` bindings into the surface's data, or `{call}` named functions; validated by the store against the catalog, not by this contract.",
          "additionalProperties": true
        },
        "visible": {
          "type": "object",
          "description": "A visibility condition over the surface's data (`eq`, `ne`, `gt`, `lt`, `and`, `or`, `not`); validated by the store.",
          "additionalProperties": true
        },
        "motion": {
          "type": "object",
          "description": "Motion presets for this component (RFC-0024 §2): `reveal`, `hover`, `speed`, `delay`, `stagger`, `replay` and later `scroll`, `loop`; enums and clamped numbers only, validated by the store against the catalog. The renderer turns them into CSS; agents never write CSS.",
          "additionalProperties": true
        }
      }
    },
    "SurfaceComponentId": {
      "type": "string",
      "description": "A component's id, unique within its surface; `root` is the tree's root (RFC-0020 §1).",
      "pattern": "^[a-z][a-z0-9-]{0,40}$"
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    },
    "Translation": {
      "type": "object",
      "description": "Links a page or entry to the other language versions of the same work (RFC-0033 §2). Staleness is computed: the source's current hash differs from source.hash.",
      "additionalProperties": false,
      "required": [
        "group",
        "method"
      ],
      "properties": {
        "group": {
          "$ref": "#/$defs/Id",
          "description": "The group's id: the original node's id, shared by every translation. May cross sites in one project."
        },
        "method": {
          "$ref": "#/$defs/TranslationMethod"
        },
        "layout": {
          "type": "string",
          "description": "linked: the original's structural changes propagate to this translation as drafts (RFC-0033 §4a); independent: nothing propagates. Absent means linked.",
          "enum": [
            "linked",
            "independent"
          ]
        },
        "source": {
          "type": "object",
          "description": "The node and revision this translation was made from. Absent on the original.",
          "additionalProperties": false,
          "required": [
            "id",
            "locale",
            "rev",
            "hash"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "siteId": {
              "$ref": "#/$defs/Id",
              "description": "The source's site when it is another site of the same project (a language edition). Absent means this site."
            },
            "locale": {
              "$ref": "#/$defs/Locale"
            },
            "rev": {
              "$ref": "#/$defs/Revision"
            },
            "hash": {
              "type": "string",
              "description": "Lower-case hex SHA-256 of the source node's canonical JSON at that revision.",
              "pattern": "^[0-9a-f]{64}$"
            }
          }
        },
        "provenance": {
          "type": "object",
          "description": "The machine-translation record: engine, glossary revision, checks run, quality score. Required when method is machine or machine-reviewed.",
          "additionalProperties": false,
          "required": [
            "engine",
            "at"
          ],
          "properties": {
            "engine": {
              "type": "string",
              "minLength": 1,
              "maxLength": 200
            },
            "glossaryRev": {
              "$ref": "#/$defs/Revision"
            },
            "score": {
              "type": "number",
              "minimum": 0,
              "maximum": 100
            },
            "checks": {
              "type": "array",
              "items": {
                "type": "string",
                "minLength": 1,
                "maxLength": 100
              },
              "maxItems": 50
            },
            "at": {
              "$ref": "#/$defs/Timestamp"
            }
          }
        },
        "review": {
          "type": "object",
          "description": "The person who reviewed this translation and when. Only humans set it.",
          "additionalProperties": false,
          "required": [
            "by",
            "at"
          ],
          "properties": {
            "by": {
              "$ref": "#/$defs/Actor"
            },
            "at": {
              "$ref": "#/$defs/Timestamp"
            }
          }
        }
      }
    },
    "TranslationMethod": {
      "type": "string",
      "description": "How a page's or entry's text came to be (RFC-0033). 'original' marks the source of a translation group; 'machine-reviewed' is machine output a person has reviewed.",
      "enum": [
        "original",
        "human",
        "machine",
        "machine-reviewed"
      ]
    }
  }
} as const;

export const SectionSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/section.schema.json",
  "title": "Section",
  "description": "A block inside a page, discriminated by `kind`. Variants are written inline (not via $ref) and `kind` is a single-value string enum so that TypeScript gets a literal union and Rust gets a serde internally-tagged enum.",
  "oneOf": [
    {
      "type": "object",
      "title": "HeroSection",
      "additionalProperties": false,
      "required": [
        "id",
        "kind",
        "heading"
      ],
      "properties": {
        "id": {
          "$ref": "#/$defs/Id"
        },
        "kind": {
          "type": "string",
          "enum": [
            "hero"
          ]
        },
        "heading": {
          "type": "string",
          "minLength": 1,
          "maxLength": 300
        },
        "subheading": {
          "type": "string",
          "maxLength": 1000
        },
        "image": {
          "$ref": "#/$defs/ImageRef"
        },
        "cta": {
          "$ref": "#/$defs/Link"
        }
      }
    },
    {
      "type": "object",
      "title": "RichTextSection",
      "additionalProperties": false,
      "required": [
        "id",
        "kind",
        "format",
        "body"
      ],
      "properties": {
        "id": {
          "$ref": "#/$defs/Id"
        },
        "kind": {
          "type": "string",
          "enum": [
            "richText"
          ]
        },
        "format": {
          "type": "string",
          "enum": [
            "markdown",
            "html"
          ]
        },
        "body": {
          "type": "string",
          "maxLength": 200000
        },
        "profile": {
          "$ref": "#/$defs/BodyProfile"
        },
        "blocks": {
          "$ref": "#/$defs/BodyBlocks"
        }
      }
    },
    {
      "type": "object",
      "title": "ImageSection",
      "additionalProperties": false,
      "required": [
        "id",
        "kind",
        "image"
      ],
      "properties": {
        "id": {
          "$ref": "#/$defs/Id"
        },
        "kind": {
          "type": "string",
          "enum": [
            "image"
          ]
        },
        "image": {
          "$ref": "#/$defs/ImageRef"
        },
        "caption": {
          "type": "string",
          "maxLength": 1000
        }
      }
    },
    {
      "type": "object",
      "title": "ContentListSection",
      "description": "Renders the newest entries of a content collection (e.g. blog posts).",
      "additionalProperties": false,
      "required": [
        "id",
        "kind",
        "collection",
        "limit",
        "sort"
      ],
      "properties": {
        "id": {
          "$ref": "#/$defs/Id"
        },
        "kind": {
          "type": "string",
          "enum": [
            "contentList"
          ]
        },
        "collection": {
          "$ref": "#/$defs/Slug"
        },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 100
        },
        "sort": {
          "type": "string",
          "enum": [
            "newest",
            "oldest",
            "title"
          ]
        },
        "filter": {
          "type": "string",
          "description": "Filter expression over term assignments (RFC-0002), e.g. 'category:news+tag:ai' or 'category:news>*'.",
          "minLength": 1,
          "maxLength": 512
        },
        "where": {
          "type": "array",
          "description": "RFC-0042: conditions on the collection's list fields, ANDed.",
          "minItems": 1,
          "maxItems": 4,
          "items": {
            "$ref": "#/$defs/FieldCondition"
          }
        },
        "orderBy": {
          "$ref": "#/$defs/FieldOrder"
        }
      }
    },
    {
      "type": "object",
      "title": "ComponentSection",
      "description": "A typed block from the block registry (RFC-0015): `type` names a registered block type (one global namespace of English names), `props` follow that type's props schema, which the store validates.",
      "additionalProperties": false,
      "required": [
        "id",
        "kind",
        "type",
        "props"
      ],
      "properties": {
        "id": {
          "$ref": "#/$defs/Id"
        },
        "kind": {
          "type": "string",
          "enum": [
            "component"
          ]
        },
        "type": {
          "type": "string",
          "pattern": "^[a-z][a-z0-9-]{1,40}$"
        },
        "catalogVersion": {
          "$ref": "#/$defs/CatalogVersion",
          "description": "RFC-0051 §5: the catalog version the section was last written against, stamped by the store on a changed section (built-in block types only). Writers' values are ignored; push and import keep them."
        },
        "props": {
          "type": "object",
          "description": "Validated against the type's props schema by the store, not by this contract.",
          "additionalProperties": true
        }
      }
    },
    {
      "type": "object",
      "title": "SurfaceSection",
      "description": "A generative UI surface (RFC-0020): a flat list of catalog components with a `root`, plus a data model their props may bind to. Written and streamed by agents as data, never code; the store checks the tree, the catalog and the limits.",
      "additionalProperties": false,
      "required": [
        "id",
        "kind",
        "catalog",
        "components"
      ],
      "properties": {
        "id": {
          "$ref": "#/$defs/Id"
        },
        "kind": {
          "type": "string",
          "enum": [
            "surface"
          ]
        },
        "catalog": {
          "type": "string",
          "description": "The catalog the surface was written for: `<theme>@<major>` (RFC-0018 manifest).",
          "pattern": "^[a-z][a-z0-9-]{0,40}@[0-9]{1,4}$"
        },
        "catalogVersion": {
          "$ref": "#/$defs/CatalogVersion",
          "description": "RFC-0051 §5: the catalog version the surface was last written against, stamped by the store on a changed section. Writers' values are ignored; push and import keep them. Read-time migrations run from it."
        },
        "components": {
          "type": "array",
          "minItems": 1,
          "maxItems": 200,
          "items": {
            "$ref": "#/$defs/SurfaceComponent"
          }
        },
        "data": {
          "type": "object",
          "description": "The surface's data model: JSON its components bind to with `{path}` (at most 64 KB serialized; the store enforces the size).",
          "additionalProperties": true
        }
      }
    }
  ],
  "$defs": {
    "Actor": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "kind",
        "id"
      ],
      "properties": {
        "kind": {
          "$ref": "#/$defs/ActorKind"
        },
        "id": {
          "$ref": "#/$defs/Id"
        },
        "name": {
          "type": "string",
          "maxLength": 200
        }
      }
    },
    "ActorKind": {
      "type": "string",
      "description": "Who performed an action. Humans and agents share one actor model so the policy engine treats them uniformly.",
      "enum": [
        "human",
        "agent",
        "system"
      ]
    },
    "BodyBlock": {
      "type": "object",
      "description": "One top-level block of a markdown body in the store's index (RFC-0014 §3). Written by the store only: a client's values are replaced on every write. `by`, `via` and `at` say who last changed the block's content, through which channel and when; they are absent for content written before the index existed.",
      "additionalProperties": false,
      "required": [
        "id",
        "hash"
      ],
      "properties": {
        "id": {
          "type": "string",
          "pattern": "^blk_[0-9A-Za-z]{8,24}$",
          "description": "Stable across writes that keep the block's content or its place among unchanged blocks."
        },
        "hash": {
          "type": "string",
          "pattern": "^[0-9a-f]{64}$",
          "description": "SHA-256 (hex) of the block's markdown without trailing whitespace."
        },
        "by": {
          "$ref": "#/$defs/Actor"
        },
        "via": {
          "type": "string",
          "enum": [
            "studio",
            "mcp",
            "api",
            "import",
            "ai-command",
            "proposal",
            "live"
          ],
          "description": "The channel of that change. `live`: a live room's checkpoint (RFC-0058 §4), with `by` the actor of the block's last step."
        },
        "at": {
          "$ref": "#/$defs/Timestamp"
        }
      }
    },
    "BodyBlocks": {
      "type": "array",
      "description": "A markdown body's block index, in body order (RFC-0014 §3). Absent means not indexed (yet, or an HTML body), never empty.",
      "maxItems": 5000,
      "items": {
        "$ref": "#/$defs/BodyBlock"
      }
    },
    "BodyProfile": {
      "type": "integer",
      "enum": [
        1
      ],
      "description": "The markdown dialect a body follows (RFC-0014 §1): 1 = Cloudhal Markdown v1 (CommonMark + GFM + `asset:` + directives; raw HTML escaped). Set by the store on markdown bodies."
    },
    "CatalogVersion": {
      "type": "string",
      "description": "RFC-0051 §1: a catalog version, `<major>.<minor>`, compared numerically (1.10 > 1.7). Content without one counts as 1.0.",
      "pattern": "^(0|[1-9][0-9]{0,2})\\.(0|[1-9][0-9]{0,3})$"
    },
    "FieldCondition": {
      "type": "object",
      "description": "RFC-0042: one condition on a typed field of the listed collection. `value` is read by the field's type: a number, YYYY-MM-DD, an RFC 3339 instant, true/false, an option value, or `now`. `values` only with `in`.",
      "additionalProperties": false,
      "required": [
        "field",
        "op"
      ],
      "properties": {
        "field": {
          "type": "string",
          "description": "A field key (site.schema.json FieldKey's pattern, repeated), or (RFC-0045 step 8c) `<reference>.<field>`: a list field of the entry a listed reference field names, one hop. Where a dotted key is allowed is checked in code.",
          "pattern": "^[a-z][A-Za-z0-9]{0,39}(\\.[a-z][A-Za-z0-9]{0,39})?$"
        },
        "op": {
          "type": "string",
          "enum": [
            "eq",
            "ne",
            "lt",
            "lte",
            "gt",
            "gte",
            "in",
            "set",
            "unset"
          ]
        },
        "value": {
          "type": "string",
          "minLength": 1,
          "maxLength": 100
        },
        "values": {
          "type": "array",
          "minItems": 1,
          "maxItems": 20,
          "uniqueItems": true,
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 100
          }
        }
      }
    },
    "FieldOrder": {
      "type": "object",
      "description": "RFC-0042: order a listing by a number, date or datetime field. Entries without a value sort last.",
      "additionalProperties": false,
      "required": [
        "field",
        "direction"
      ],
      "properties": {
        "field": {
          "type": "string",
          "description": "A field key (site.schema.json FieldKey's pattern, repeated).",
          "pattern": "^[a-z][A-Za-z0-9]{0,39}$"
        },
        "direction": {
          "type": "string",
          "enum": [
            "asc",
            "desc"
          ]
        }
      }
    },
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "ImageRef": {
      "type": "object",
      "description": "Reference to an image. With `assetId` the image is an Asset node (RFC-0004): the store writes its media URL into `src`, and its size into `width` and `height`, as a fallback for readers that do not resolve assets. Without it, `src` is a relative path or an absolute URL, as before.",
      "additionalProperties": false,
      "required": [
        "src",
        "alt"
      ],
      "properties": {
        "assetId": {
          "$ref": "#/$defs/Id",
          "description": "The Asset node shown (RFC-0004). Renderers that know assets resolve it and ignore `src`."
        },
        "src": {
          "type": "string",
          "minLength": 1,
          "maxLength": 2048
        },
        "alt": {
          "type": "string",
          "maxLength": 500
        },
        "width": {
          "type": "integer",
          "minimum": 1
        },
        "height": {
          "type": "integer",
          "minimum": 1
        }
      }
    },
    "Link": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "label",
        "href"
      ],
      "properties": {
        "label": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "href": {
          "type": "string",
          "minLength": 1,
          "maxLength": 2048
        },
        "external": {
          "type": "boolean"
        }
      }
    },
    "Slug": {
      "type": "string",
      "description": "Lower-case URL segment.",
      "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
      "minLength": 1,
      "maxLength": 128
    },
    "SurfaceComponent": {
      "type": "object",
      "description": "One element of a generative UI surface (RFC-0020 §1), in a flat list: `component` names a catalog entry (a PascalCase built-in primitive such as `Stack`, or a registry block type such as `callout`), `children` refer to other ids of the same surface, and `props` follow the entry's schema, which the store checks. Field names follow A2UI v0.9.",
      "additionalProperties": false,
      "required": [
        "id",
        "component"
      ],
      "properties": {
        "id": {
          "$ref": "#/$defs/SurfaceComponentId"
        },
        "component": {
          "type": "string",
          "pattern": "^(?:[A-Z][A-Za-z0-9]{1,40}|[a-z][a-z0-9-]{1,40})$"
        },
        "children": {
          "type": "array",
          "maxItems": 200,
          "items": {
            "$ref": "#/$defs/SurfaceComponentId"
          }
        },
        "props": {
          "type": "object",
          "description": "Literal values, `{path}` bindings into the surface's data, or `{call}` named functions; validated by the store against the catalog, not by this contract.",
          "additionalProperties": true
        },
        "visible": {
          "type": "object",
          "description": "A visibility condition over the surface's data (`eq`, `ne`, `gt`, `lt`, `and`, `or`, `not`); validated by the store.",
          "additionalProperties": true
        },
        "motion": {
          "type": "object",
          "description": "Motion presets for this component (RFC-0024 §2): `reveal`, `hover`, `speed`, `delay`, `stagger`, `replay` and later `scroll`, `loop`; enums and clamped numbers only, validated by the store against the catalog. The renderer turns them into CSS; agents never write CSS.",
          "additionalProperties": true
        }
      }
    },
    "SurfaceComponentId": {
      "type": "string",
      "description": "A component's id, unique within its surface; `root` is the tree's root (RFC-0020 §1).",
      "pattern": "^[a-z][a-z0-9-]{0,40}$"
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const ContentEntrySchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/content-entry.schema.json",
  "title": "ContentEntry",
  "description": "A structured content item in a named collection (e.g. collection 'posts'). Core fields are typed; collection-specific fields live in `fields` and are validated by the collection's own schema in a later phase.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "id",
    "siteId",
    "collection",
    "slug",
    "locale",
    "status",
    "title",
    "body",
    "fields",
    "tags",
    "author",
    "rev",
    "createdAt",
    "updatedAt"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "id": {
      "$ref": "#/$defs/Id"
    },
    "siteId": {
      "$ref": "#/$defs/Id"
    },
    "collection": {
      "$ref": "#/$defs/Slug"
    },
    "slug": {
      "$ref": "#/$defs/Slug"
    },
    "locale": {
      "$ref": "#/$defs/Locale"
    },
    "status": {
      "$ref": "#/$defs/PublishStatus"
    },
    "title": {
      "type": "string",
      "minLength": 1,
      "maxLength": 300
    },
    "summary": {
      "type": "string",
      "maxLength": 2000
    },
    "body": {
      "$ref": "#/$defs/Body"
    },
    "fields": {
      "type": "object",
      "description": "Collection-specific values, keyed by field. A collection with typed fields (RFC-0041, Site.collections.<key>.fields) checks each value against its definition on write; otherwise any JSON. An absent key means no value. A reference value is a translation group id or a list of them, a repeater value a list of flat objects (RFC-0045).",
      "additionalProperties": true
    },
    "tags": {
      "type": "array",
      "description": "Deprecated by RFC-0002: use `terms.tag`. Still accepted on input for one release and translated into terms; the store then writes []. Removed in schemaVersion 2.",
      "deprecated": true,
      "items": {
        "$ref": "#/$defs/Slug"
      },
      "uniqueItems": true,
      "maxItems": 50
    },
    "terms": {
      "type": "object",
      "description": "Term assignments by taxonomy key (e.g. 'category', 'tag'). Terms are referenced by id, independent of locale. A taxonomy without terms is omitted, never an empty object.",
      "propertyNames": {
        "$ref": "#/$defs/Slug"
      },
      "minProperties": 1,
      "maxProperties": 10,
      "additionalProperties": {
        "$ref": "#/$defs/TermAssignment"
      }
    },
    "author": {
      "$ref": "#/$defs/Actor"
    },
    "coverImage": {
      "$ref": "#/$defs/ImageRef"
    },
    "publishedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "availability": {
      "$ref": "#/$defs/Availability"
    },
    "rev": {
      "$ref": "#/$defs/Revision"
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "updatedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "translation": {
      "$ref": "#/$defs/Translation"
    },
    "metadata": {
      "$ref": "#/$defs/Metadata"
    },
    "corrections": {
      "type": "array",
      "description": "Corrections, clarifications and updates appended to the entry, oldest first (RFC-0019 §2). The store stamps `at`; an item that has been live can no longer be removed, and only a person may edit its note.",
      "items": {
        "$ref": "#/$defs/Correction"
      },
      "maxItems": 100
    }
  },
  "$defs": {
    "Actor": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "kind",
        "id"
      ],
      "properties": {
        "kind": {
          "$ref": "#/$defs/ActorKind"
        },
        "id": {
          "$ref": "#/$defs/Id"
        },
        "name": {
          "type": "string",
          "maxLength": 200
        }
      }
    },
    "ActorKind": {
      "type": "string",
      "description": "Who performed an action. Humans and agents share one actor model so the policy engine treats them uniformly.",
      "enum": [
        "human",
        "agent",
        "system"
      ]
    },
    "Availability": {
      "type": "object",
      "description": "Time gates of a page or content entry (RFC-0008): the published site shows the node only from `from` (inclusive: an embargo) until `until` (exclusive: an expiry), checked at render time, so the gates hold even when no scheduler runs. Before `from` and from `until` on, the node is absent from every public route, list, feed, sitemap and search output; previews still show it. At least one gate; writers check that `from` is before `until`.",
      "additionalProperties": false,
      "minProperties": 1,
      "properties": {
        "from": {
          "$ref": "#/$defs/Timestamp"
        },
        "until": {
          "$ref": "#/$defs/Timestamp"
        }
      }
    },
    "Body": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "format",
        "value"
      ],
      "properties": {
        "format": {
          "type": "string",
          "enum": [
            "markdown",
            "html"
          ]
        },
        "value": {
          "type": "string",
          "maxLength": 1000000
        },
        "profile": {
          "$ref": "#/$defs/BodyProfile"
        },
        "blocks": {
          "$ref": "#/$defs/BodyBlocks"
        }
      }
    },
    "BodyBlock": {
      "type": "object",
      "description": "One top-level block of a markdown body in the store's index (RFC-0014 §3). Written by the store only: a client's values are replaced on every write. `by`, `via` and `at` say who last changed the block's content, through which channel and when; they are absent for content written before the index existed.",
      "additionalProperties": false,
      "required": [
        "id",
        "hash"
      ],
      "properties": {
        "id": {
          "type": "string",
          "pattern": "^blk_[0-9A-Za-z]{8,24}$",
          "description": "Stable across writes that keep the block's content or its place among unchanged blocks."
        },
        "hash": {
          "type": "string",
          "pattern": "^[0-9a-f]{64}$",
          "description": "SHA-256 (hex) of the block's markdown without trailing whitespace."
        },
        "by": {
          "$ref": "#/$defs/Actor"
        },
        "via": {
          "type": "string",
          "enum": [
            "studio",
            "mcp",
            "api",
            "import",
            "ai-command",
            "proposal",
            "live"
          ],
          "description": "The channel of that change. `live`: a live room's checkpoint (RFC-0058 §4), with `by` the actor of the block's last step."
        },
        "at": {
          "$ref": "#/$defs/Timestamp"
        }
      }
    },
    "BodyBlocks": {
      "type": "array",
      "description": "A markdown body's block index, in body order (RFC-0014 §3). Absent means not indexed (yet, or an HTML body), never empty.",
      "maxItems": 5000,
      "items": {
        "$ref": "#/$defs/BodyBlock"
      }
    },
    "BodyProfile": {
      "type": "integer",
      "enum": [
        1
      ],
      "description": "The markdown dialect a body follows (RFC-0014 §1): 1 = Cloudhal Markdown v1 (CommonMark + GFM + `asset:` + directives; raw HTML escaped). Set by the store on markdown bodies."
    },
    "Correction": {
      "type": "object",
      "description": "One correction notice (RFC-0019 §2).",
      "additionalProperties": false,
      "required": [
        "id",
        "kind",
        "at",
        "note"
      ],
      "properties": {
        "id": {
          "$ref": "#/$defs/Id"
        },
        "kind": {
          "type": "string",
          "enum": [
            "correction",
            "clarification",
            "update"
          ]
        },
        "at": {
          "$ref": "#/$defs/Timestamp",
          "description": "When it was written; set by the store, never by the caller."
        },
        "note": {
          "type": "string",
          "description": "What changed, in markdown (inline).",
          "minLength": 1,
          "maxLength": 2000
        },
        "snapshotId": {
          "$ref": "#/$defs/Id",
          "description": "The snapshot it was first published in."
        }
      }
    },
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "ImageRef": {
      "type": "object",
      "description": "Reference to an image. With `assetId` the image is an Asset node (RFC-0004): the store writes its media URL into `src`, and its size into `width` and `height`, as a fallback for readers that do not resolve assets. Without it, `src` is a relative path or an absolute URL, as before.",
      "additionalProperties": false,
      "required": [
        "src",
        "alt"
      ],
      "properties": {
        "assetId": {
          "$ref": "#/$defs/Id",
          "description": "The Asset node shown (RFC-0004). Renderers that know assets resolve it and ignore `src`."
        },
        "src": {
          "type": "string",
          "minLength": 1,
          "maxLength": 2048
        },
        "alt": {
          "type": "string",
          "maxLength": 500
        },
        "width": {
          "type": "integer",
          "minimum": 1
        },
        "height": {
          "type": "integer",
          "minimum": 1
        }
      }
    },
    "Locale": {
      "type": "string",
      "description": "BCP 47 language tag, e.g. en, tr, en-US.",
      "pattern": "^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$"
    },
    "Metadata": {
      "type": "object",
      "description": "Free-form string-to-string map for extensions. Keys should be namespaced (e.g. cloudhal.source).",
      "additionalProperties": {
        "type": "string"
      }
    },
    "PublishStatus": {
      "type": "string",
      "description": "Editorial lifecycle of a page or content entry.",
      "enum": [
        "draft",
        "review",
        "published",
        "archived"
      ]
    },
    "Revision": {
      "type": "integer",
      "description": "Monotonic per-node revision used for optimistic locking (compare-and-swap on write).",
      "minimum": 0
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Slug": {
      "type": "string",
      "description": "Lower-case URL segment.",
      "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
      "minLength": 1,
      "maxLength": 128
    },
    "TermAssignment": {
      "type": "object",
      "description": "Terms of one taxonomy on one entry, in display order. The primary term is explicit and never derived from the order.",
      "additionalProperties": false,
      "required": [
        "ids"
      ],
      "properties": {
        "ids": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/Id"
          },
          "minItems": 1,
          "maxItems": 50,
          "uniqueItems": true
        },
        "primary": {
          "$ref": "#/$defs/Id",
          "description": "The entry's main term in this taxonomy (breadcrumbs, articleSection, later permalinks). Must be one of `ids`."
        }
      }
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    },
    "Translation": {
      "type": "object",
      "description": "Links a page or entry to the other language versions of the same work (RFC-0033 §2). Staleness is computed: the source's current hash differs from source.hash.",
      "additionalProperties": false,
      "required": [
        "group",
        "method"
      ],
      "properties": {
        "group": {
          "$ref": "#/$defs/Id",
          "description": "The group's id: the original node's id, shared by every translation. May cross sites in one project."
        },
        "method": {
          "$ref": "#/$defs/TranslationMethod"
        },
        "layout": {
          "type": "string",
          "description": "linked: the original's structural changes propagate to this translation as drafts (RFC-0033 §4a); independent: nothing propagates. Absent means linked.",
          "enum": [
            "linked",
            "independent"
          ]
        },
        "source": {
          "type": "object",
          "description": "The node and revision this translation was made from. Absent on the original.",
          "additionalProperties": false,
          "required": [
            "id",
            "locale",
            "rev",
            "hash"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "siteId": {
              "$ref": "#/$defs/Id",
              "description": "The source's site when it is another site of the same project (a language edition). Absent means this site."
            },
            "locale": {
              "$ref": "#/$defs/Locale"
            },
            "rev": {
              "$ref": "#/$defs/Revision"
            },
            "hash": {
              "type": "string",
              "description": "Lower-case hex SHA-256 of the source node's canonical JSON at that revision.",
              "pattern": "^[0-9a-f]{64}$"
            }
          }
        },
        "provenance": {
          "type": "object",
          "description": "The machine-translation record: engine, glossary revision, checks run, quality score. Required when method is machine or machine-reviewed.",
          "additionalProperties": false,
          "required": [
            "engine",
            "at"
          ],
          "properties": {
            "engine": {
              "type": "string",
              "minLength": 1,
              "maxLength": 200
            },
            "glossaryRev": {
              "$ref": "#/$defs/Revision"
            },
            "score": {
              "type": "number",
              "minimum": 0,
              "maximum": 100
            },
            "checks": {
              "type": "array",
              "items": {
                "type": "string",
                "minLength": 1,
                "maxLength": 100
              },
              "maxItems": 50
            },
            "at": {
              "$ref": "#/$defs/Timestamp"
            }
          }
        },
        "review": {
          "type": "object",
          "description": "The person who reviewed this translation and when. Only humans set it.",
          "additionalProperties": false,
          "required": [
            "by",
            "at"
          ],
          "properties": {
            "by": {
              "$ref": "#/$defs/Actor"
            },
            "at": {
              "$ref": "#/$defs/Timestamp"
            }
          }
        }
      }
    },
    "TranslationMethod": {
      "type": "string",
      "description": "How a page's or entry's text came to be (RFC-0033). 'original' marks the source of a translation group; 'machine-reviewed' is machine output a person has reviewed.",
      "enum": [
        "original",
        "human",
        "machine",
        "machine-reviewed"
      ]
    }
  }
} as const;

export const SnapshotSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/snapshot.schema.json",
  "title": "Snapshot",
  "description": "Immutable record of a site's node set at one instant: which nodes existed, at which revision, with which content hash. Every mutation by an agent produces one; publish and rollback point the site at one. Node bodies are stored by hash in the blob store, not here.",
  "oneOf": [
    {
      "type": "object",
      "title": "SnapshotV1",
      "description": "Version 1: the node refs inline, as a list.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "id",
        "siteId",
        "siteRev",
        "reason",
        "actor",
        "nodes",
        "summary",
        "createdAt"
      ],
      "properties": {
        "schemaVersion": {
          "type": "integer",
          "enum": [
            1
          ]
        },
        "id": {
          "$ref": "#/$defs/Id"
        },
        "siteId": {
          "$ref": "#/$defs/Id"
        },
        "parentId": {
          "$ref": "#/$defs/Id",
          "description": "Previous snapshot in this site's history; absent for the first one."
        },
        "siteRev": {
          "$ref": "#/$defs/Revision"
        },
        "reason": {
          "$ref": "#/$defs/SnapshotReason"
        },
        "label": {
          "$ref": "#/$defs/SnapshotLabel"
        },
        "actor": {
          "$ref": "#/$defs/Actor"
        },
        "nodes": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/NodeRef"
          }
        },
        "summary": {
          "$ref": "#/$defs/ChangeSummary"
        },
        "createdAt": {
          "$ref": "#/$defs/Timestamp"
        },
        "metadata": {
          "$ref": "#/$defs/Metadata"
        }
      }
    },
    {
      "type": "object",
      "title": "SnapshotV2",
      "description": "Version 2 (RFC-0059): a header that names its node refs by the root of a tree.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "id",
        "siteId",
        "siteRev",
        "reason",
        "actor",
        "refs",
        "summary",
        "createdAt"
      ],
      "properties": {
        "schemaVersion": {
          "type": "integer",
          "enum": [
            2
          ]
        },
        "id": {
          "$ref": "#/$defs/Id"
        },
        "siteId": {
          "$ref": "#/$defs/Id"
        },
        "parentId": {
          "$ref": "#/$defs/Id",
          "description": "Previous snapshot in this site's history; absent for the first one."
        },
        "siteRev": {
          "$ref": "#/$defs/Revision"
        },
        "reason": {
          "$ref": "#/$defs/SnapshotReason"
        },
        "label": {
          "$ref": "#/$defs/SnapshotLabel"
        },
        "actor": {
          "$ref": "#/$defs/Actor"
        },
        "refs": {
          "$ref": "#/$defs/RefTree",
          "description": "The snapshot's node refs, as a content-addressed tree (RFC-0059). Read them through `GET /snapshots/:id/refs`."
        },
        "summary": {
          "$ref": "#/$defs/ChangeSummary"
        },
        "createdAt": {
          "$ref": "#/$defs/Timestamp"
        },
        "metadata": {
          "$ref": "#/$defs/Metadata"
        },
        "squashedInto": {
          "$ref": "#/$defs/Id",
          "description": "Set when retention squashed this snapshot: its refs were dropped and the named later snapshot keeps its changes (RFC-0059 §3)."
        }
      }
    }
  ],
  "$defs": {
    "Actor": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "kind",
        "id"
      ],
      "properties": {
        "kind": {
          "$ref": "#/$defs/ActorKind"
        },
        "id": {
          "$ref": "#/$defs/Id"
        },
        "name": {
          "type": "string",
          "maxLength": 200
        }
      }
    },
    "ActorKind": {
      "type": "string",
      "description": "Who performed an action. Humans and agents share one actor model so the policy engine treats them uniformly.",
      "enum": [
        "human",
        "agent",
        "system"
      ]
    },
    "ChangeSummary": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "added",
        "changed",
        "removed"
      ],
      "properties": {
        "added": {
          "type": "integer",
          "minimum": 0
        },
        "changed": {
          "type": "integer",
          "minimum": 0
        },
        "removed": {
          "type": "integer",
          "minimum": 0
        }
      }
    },
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "Metadata": {
      "type": "object",
      "description": "Free-form string-to-string map for extensions. Keys should be namespaced (e.g. cloudhal.source).",
      "additionalProperties": {
        "type": "string"
      }
    },
    "NodeRef": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "id",
        "kind",
        "rev",
        "hash"
      ],
      "properties": {
        "id": {
          "$ref": "#/$defs/Id"
        },
        "kind": {
          "type": "string",
          "enum": [
            "site",
            "page",
            "contentEntry",
            "taxonomy",
            "term",
            "redirect",
            "menu",
            "asset",
            "glossary"
          ]
        },
        "rev": {
          "$ref": "#/$defs/Revision"
        },
        "hash": {
          "type": "string",
          "description": "Lower-case hex SHA-256 of the node's canonical JSON.",
          "pattern": "^[0-9a-f]{64}$"
        }
      }
    },
    "RefTree": {
      "type": "object",
      "description": "A snapshot's node refs as a tree of buckets (RFC-0059 §1): the format, the root manifest's SHA-256, the number of refs and the bytes of the bodies they name.",
      "additionalProperties": false,
      "required": [
        "format",
        "root",
        "count",
        "bytes"
      ],
      "properties": {
        "format": {
          "type": "string",
          "enum": [
            "tree/1"
          ]
        },
        "root": {
          "type": "string",
          "description": "Lower-case hex SHA-256 of the canonical root manifest.",
          "pattern": "^[0-9a-f]{64}$"
        },
        "count": {
          "type": "integer",
          "minimum": 0
        },
        "bytes": {
          "type": "integer",
          "minimum": 0
        }
      }
    },
    "Revision": {
      "type": "integer",
      "description": "Monotonic per-node revision used for optimistic locking (compare-and-swap on write).",
      "minimum": 0
    },
    "SnapshotLabel": {
      "type": "string",
      "maxLength": 200
    },
    "SnapshotReason": {
      "type": "string",
      "enum": [
        "manual",
        "agentMutation",
        "publish",
        "rollback",
        "scheduled",
        "import"
      ]
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const SkillManifestSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/skill-manifest.schema.json",
  "title": "SkillManifest",
  "description": "YAML frontmatter of a SKILL.md, exactly the six fields of the Agent Skills specification (agentskills.io). Cloudhal-specific data goes under `metadata` as flat string keys prefixed `cloudhal.` (schemaVersion, requiresCapabilities, scopes, approval); nested vendor blocks are rejected by hosted skill uploaders.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "name",
    "description"
  ],
  "properties": {
    "name": {
      "type": "string",
      "description": "Lower-case kebab-case; must equal the skill directory name.",
      "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
      "minLength": 1,
      "maxLength": 64
    },
    "description": {
      "type": "string",
      "minLength": 1,
      "maxLength": 1024
    },
    "license": {
      "type": "string",
      "maxLength": 200
    },
    "compatibility": {
      "type": "string",
      "maxLength": 500
    },
    "metadata": {
      "$ref": "#/$defs/Metadata"
    },
    "allowed-tools": {
      "type": "string",
      "description": "Space-separated tool names the skill may call (experimental in the spec).",
      "maxLength": 2000
    }
  },
  "$defs": {
    "Metadata": {
      "type": "object",
      "description": "Free-form string-to-string map for extensions. Keys should be namespaced (e.g. cloudhal.source).",
      "additionalProperties": {
        "type": "string"
      }
    }
  }
} as const;

export const TaxonomySchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/taxonomy.schema.json",
  "title": "Taxonomy",
  "description": "A classification scheme of a site (e.g. 'category', 'tag', 'series') and its rules: hierarchy, who may create terms, how many terms an entry takes, and how its archives are published. Terms are separate nodes (term.schema.json) that point here by id (RFC-0002).",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "id",
    "siteId",
    "key",
    "labels",
    "hierarchical",
    "allowNewTerms",
    "required",
    "archive",
    "feed",
    "minEntriesToIndex",
    "rev",
    "createdAt",
    "updatedAt"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "id": {
      "$ref": "#/$defs/Id"
    },
    "siteId": {
      "$ref": "#/$defs/Id"
    },
    "key": {
      "$ref": "#/$defs/Slug",
      "description": "Stable name of the taxonomy, unique per site and immutable once created. ContentEntry.terms and filter expressions use it (e.g. 'category:news')."
    },
    "labels": {
      "type": "object",
      "description": "Display names per locale. Must contain the site's default locale.",
      "propertyNames": {
        "$ref": "#/$defs/Locale"
      },
      "minProperties": 1,
      "additionalProperties": {
        "$ref": "#/$defs/TaxonomyLabel"
      }
    },
    "hierarchical": {
      "type": "boolean",
      "description": "Terms may have a parent term (categories). Flat when false (tags)."
    },
    "allowNewTerms": {
      "type": "string",
      "description": "Who may add terms. none: people only. propose: agents may create terms with status 'proposed' that wait for a person. free: agents may create active terms.",
      "enum": [
        "none",
        "propose",
        "free"
      ]
    },
    "required": {
      "type": "boolean",
      "description": "An entry in review or published status must have at least one term of this taxonomy and an explicit primary term."
    },
    "maxPerEntry": {
      "type": "integer",
      "description": "Most terms of this taxonomy one entry may carry. Absent: the contract limit of 50.",
      "minimum": 1,
      "maximum": 50
    },
    "collections": {
      "type": "array",
      "description": "Collections this taxonomy applies to. Absent: every collection.",
      "items": {
        "$ref": "#/$defs/Slug"
      },
      "minItems": 1,
      "maxItems": 50,
      "uniqueItems": true
    },
    "archive": {
      "$ref": "#/$defs/TaxonomyArchive"
    },
    "feed": {
      "type": "boolean",
      "description": "Publish an RSS feed per term at <archive.basePath>/<slug>/rss.xml. Requires archive.enabled."
    },
    "minEntriesToIndex": {
      "type": "integer",
      "description": "Archives listing fewer published entries than this are served with robots 'noindex, follow' and left out of the sitemap.",
      "minimum": 0,
      "maximum": 1000
    },
    "rev": {
      "$ref": "#/$defs/Revision"
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "updatedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "metadata": {
      "$ref": "#/$defs/Metadata"
    }
  },
  "$defs": {
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "Locale": {
      "type": "string",
      "description": "BCP 47 language tag, e.g. en, tr, en-US.",
      "pattern": "^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$"
    },
    "Metadata": {
      "type": "object",
      "description": "Free-form string-to-string map for extensions. Keys should be namespaced (e.g. cloudhal.source).",
      "additionalProperties": {
        "type": "string"
      }
    },
    "Path": {
      "type": "string",
      "description": "Absolute URL path of a route the site owns: starts with '/', lower-case slug segments, no trailing slash except root.",
      "pattern": "^/(?:[a-z0-9]+(?:-[a-z0-9]+)*(?:/[a-z0-9]+(?:-[a-z0-9]+)*)*)?$",
      "maxLength": 1024
    },
    "Revision": {
      "type": "integer",
      "description": "Monotonic per-node revision used for optimistic locking (compare-and-swap on write).",
      "minimum": 0
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Slug": {
      "type": "string",
      "description": "Lower-case URL segment.",
      "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
      "minLength": 1,
      "maxLength": 128
    },
    "TaxonomyArchive": {
      "type": "object",
      "description": "Public archive pages: <basePath>/<term-slug> and <basePath>/<term-slug>/page/<n>.",
      "additionalProperties": false,
      "required": [
        "enabled",
        "basePath"
      ],
      "properties": {
        "enabled": {
          "type": "boolean"
        },
        "basePath": {
          "$ref": "#/$defs/Path"
        }
      }
    },
    "TaxonomyLabel": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "singular",
        "plural"
      ],
      "properties": {
        "singular": {
          "type": "string",
          "minLength": 1,
          "maxLength": 100
        },
        "plural": {
          "type": "string",
          "minLength": 1,
          "maxLength": 100
        },
        "description": {
          "type": "string",
          "maxLength": 1000
        }
      }
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const TermSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/term.schema.json",
  "title": "Term",
  "description": "One concept in a taxonomy (a category, a tag, a series). Content refers to terms by id, independent of locale; names, synonyms, archive intro and SEO are per locale. Renames, merges and retirements keep the id and leave redirects behind; `proposedBy` records the actor that proposed it (RFC-0002).",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "id",
    "siteId",
    "taxonomyId",
    "slug",
    "status",
    "visibility",
    "labels",
    "rev",
    "createdAt",
    "updatedAt"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "id": {
      "$ref": "#/$defs/Id"
    },
    "siteId": {
      "$ref": "#/$defs/Id"
    },
    "taxonomyId": {
      "$ref": "#/$defs/Id"
    },
    "slug": {
      "$ref": "#/$defs/Slug",
      "description": "URL segment of the term's archive; unique within its taxonomy, together with every slug in any term's slugHistory."
    },
    "status": {
      "type": "string",
      "description": "active: usable and public (subject to visibility). proposed: created by an agent, waiting for a person; assignable but never public. retired: no new assignments, no archive.",
      "enum": [
        "active",
        "proposed",
        "retired"
      ]
    },
    "visibility": {
      "type": "string",
      "description": "internal terms have no archive, feed or sitemap entry and are not shown on entries; themes and filters may still use them.",
      "enum": [
        "public",
        "internal"
      ]
    },
    "labels": {
      "type": "object",
      "description": "Names per locale. Must contain the site's default locale.",
      "propertyNames": {
        "$ref": "#/$defs/Locale"
      },
      "minProperties": 1,
      "additionalProperties": {
        "$ref": "#/$defs/TermLabel"
      }
    },
    "parentId": {
      "$ref": "#/$defs/Id",
      "description": "Parent term in the same taxonomy; only in hierarchical taxonomies. No cycles."
    },
    "position": {
      "type": "integer",
      "description": "Order among sibling terms (same taxonomy and parent), lowest first, for menus and sidebars. Terms without a position follow, by name.",
      "minimum": 0,
      "maximum": 100000
    },
    "image": {
      "$ref": "#/$defs/ImageRef"
    },
    "links": {
      "type": "array",
      "description": "Profile links shown with the term and given to search engines as sameAs, such as an author's pages elsewhere (RFC-0019 §1).",
      "maxItems": 10,
      "items": {
        "$ref": "#/$defs/Link"
      }
    },
    "slugHistory": {
      "type": "array",
      "description": "Earlier slugs, oldest first. Old slugs stay reserved in the taxonomy and still resolve when an agent assigns by slug.",
      "items": {
        "$ref": "#/$defs/Slug"
      },
      "minItems": 1,
      "maxItems": 50,
      "uniqueItems": true
    },
    "mergedInto": {
      "$ref": "#/$defs/Id",
      "description": "Set when this term was merged into another active term of the same taxonomy; status is then 'retired'."
    },
    "proposedBy": {
      "$ref": "#/$defs/Actor"
    },
    "rev": {
      "$ref": "#/$defs/Revision"
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "updatedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "metadata": {
      "$ref": "#/$defs/Metadata"
    }
  },
  "$defs": {
    "Actor": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "kind",
        "id"
      ],
      "properties": {
        "kind": {
          "$ref": "#/$defs/ActorKind"
        },
        "id": {
          "$ref": "#/$defs/Id"
        },
        "name": {
          "type": "string",
          "maxLength": 200
        }
      }
    },
    "ActorKind": {
      "type": "string",
      "description": "Who performed an action. Humans and agents share one actor model so the policy engine treats them uniformly.",
      "enum": [
        "human",
        "agent",
        "system"
      ]
    },
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "ImageRef": {
      "type": "object",
      "description": "Reference to an image. With `assetId` the image is an Asset node (RFC-0004): the store writes its media URL into `src`, and its size into `width` and `height`, as a fallback for readers that do not resolve assets. Without it, `src` is a relative path or an absolute URL, as before.",
      "additionalProperties": false,
      "required": [
        "src",
        "alt"
      ],
      "properties": {
        "assetId": {
          "$ref": "#/$defs/Id",
          "description": "The Asset node shown (RFC-0004). Renderers that know assets resolve it and ignore `src`."
        },
        "src": {
          "type": "string",
          "minLength": 1,
          "maxLength": 2048
        },
        "alt": {
          "type": "string",
          "maxLength": 500
        },
        "width": {
          "type": "integer",
          "minimum": 1
        },
        "height": {
          "type": "integer",
          "minimum": 1
        }
      }
    },
    "Link": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "label",
        "href"
      ],
      "properties": {
        "label": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "href": {
          "type": "string",
          "minLength": 1,
          "maxLength": 2048
        },
        "external": {
          "type": "boolean"
        }
      }
    },
    "Locale": {
      "type": "string",
      "description": "BCP 47 language tag, e.g. en, tr, en-US.",
      "pattern": "^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$"
    },
    "Metadata": {
      "type": "object",
      "description": "Free-form string-to-string map for extensions. Keys should be namespaced (e.g. cloudhal.source).",
      "additionalProperties": {
        "type": "string"
      }
    },
    "Revision": {
      "type": "integer",
      "description": "Monotonic per-node revision used for optimistic locking (compare-and-swap on write).",
      "minimum": 0
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Seo": {
      "type": "object",
      "description": "Search and social metadata of a routable node (page, term archive).",
      "additionalProperties": false,
      "properties": {
        "title": {
          "type": "string",
          "maxLength": 300
        },
        "description": {
          "type": "string",
          "maxLength": 500
        },
        "noindex": {
          "type": "boolean"
        },
        "canonical": {
          "type": "string",
          "maxLength": 2048
        },
        "ogImage": {
          "$ref": "#/$defs/ImageRef"
        }
      }
    },
    "Slug": {
      "type": "string",
      "description": "Lower-case URL segment.",
      "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
      "minLength": 1,
      "maxLength": 128
    },
    "TermLabel": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "name"
      ],
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "slug": {
          "$ref": "#/$defs/Slug",
          "description": "This locale's archive slug (RFC-0033); absent uses the term's slug. Never set for the site's default locale, whose slug is the term's own; unique per taxonomy and locale."
        },
        "altNames": {
          "type": "array",
          "description": "Synonyms (SKOS altLabel). Matched when an agent or editor assigns by name; never shown as separate terms.",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 200
          },
          "minItems": 1,
          "maxItems": 50,
          "uniqueItems": true
        },
        "description": {
          "type": "string",
          "description": "Markdown introduction shown at the top of the archive.",
          "maxLength": 20000
        },
        "role": {
          "type": "string",
          "description": "A short role or title shown with the term, such as an author's \"Senior reporter\" (RFC-0019 §1).",
          "minLength": 1,
          "maxLength": 120
        },
        "seo": {
          "$ref": "#/$defs/Seo"
        }
      }
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const RedirectSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/redirect.schema.json",
  "title": "Redirect",
  "description": "An HTTP redirect from a path the site no longer serves. Created automatically when a published entry or a term changes slug, when terms are merged or retired, and by people. Snapshotted and published like every other node (RFC-0002).",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "id",
    "siteId",
    "from",
    "to",
    "status",
    "match",
    "reason",
    "rev",
    "createdAt",
    "updatedAt"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "id": {
      "$ref": "#/$defs/Id"
    },
    "siteId": {
      "$ref": "#/$defs/Id"
    },
    "from": {
      "type": "string",
      "description": "Request path to redirect: starts with '/', no query, fragment, backslash or trailing slash (root excepted). Unique per site and locale; never a path the site currently serves.",
      "pattern": "^/(?:[^\\s?#/\\\\]+(?:/[^\\s?#/\\\\]+)*)?$",
      "maxLength": 1024
    },
    "locale": {
      "$ref": "#/$defs/Locale",
      "description": "The locale whose URLs `from` belongs to (RFC-0033); absent means the site's default locale. `from` is the path inside that locale, without its prefix or domain. Unique per site and locale."
    },
    "to": {
      "type": "string",
      "description": "Target: a site path (may carry a query or fragment) or an absolute https URL. Protocol-relative ('//host') and backslash forms are rejected.",
      "pattern": "^(?:/(?![/\\\\])[^\\s\\\\]*|https://[^\\s\\\\/?#]+(?:[/?#][^\\s\\\\]*)?)$",
      "maxLength": 2048
    },
    "status": {
      "type": "integer",
      "description": "301 (permanent) for slug changes, merges and retirements; 302 (temporary) only for manual redirects.",
      "enum": [
        301,
        302
      ]
    },
    "match": {
      "type": "string",
      "description": "exact: only `from` itself. prefix: `from` and every path below it; the rest of the path is appended to `to` (archives: /tag/old/page/2 → /tag/new/page/2).",
      "enum": [
        "exact",
        "prefix"
      ]
    },
    "reason": {
      "type": "string",
      "enum": [
        "slug-change",
        "merge",
        "retire",
        "manual"
      ]
    },
    "source": {
      "$ref": "#/$defs/RedirectSource"
    },
    "note": {
      "type": "string",
      "maxLength": 500
    },
    "rev": {
      "$ref": "#/$defs/Revision"
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "updatedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "metadata": {
      "$ref": "#/$defs/Metadata"
    }
  },
  "$defs": {
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "Locale": {
      "type": "string",
      "description": "BCP 47 language tag, e.g. en, tr, en-US.",
      "pattern": "^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$"
    },
    "Metadata": {
      "type": "object",
      "description": "Free-form string-to-string map for extensions. Keys should be namespaced (e.g. cloudhal.source).",
      "additionalProperties": {
        "type": "string"
      }
    },
    "RedirectSource": {
      "type": "object",
      "description": "The node whose earlier URL this redirect preserves (automatic redirects). Used to collapse chains on later renames and to list a node's old URLs.",
      "additionalProperties": false,
      "required": [
        "kind",
        "id"
      ],
      "properties": {
        "kind": {
          "type": "string",
          "enum": [
            "page",
            "contentEntry",
            "term"
          ]
        },
        "id": {
          "$ref": "#/$defs/Id"
        }
      }
    },
    "Revision": {
      "type": "integer",
      "description": "Monotonic per-node revision used for optimistic locking (compare-and-swap on write).",
      "minimum": 0
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const AssetSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/asset.schema.json",
  "title": "Asset",
  "description": "A media file of a site (image, video, audio, document, data) as a graph node: its bytes are identified by SHA-256 and stored once per site in the blob store under a content-addressed key, or kept elsewhere (`storage.kind: external`, e.g. a Zenodo or Hugging Face file). Pages, entries and terms refer to it by id (`ImageRef.assetId`, markdown `asset:<id>`). Snapshotted like every node, so a deleted asset's bytes stay while any snapshot references it (RFC-0004).",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "id",
    "siteId",
    "kind",
    "mediaType",
    "bytes",
    "sha256",
    "slug",
    "storage",
    "status",
    "uploadedBy",
    "source",
    "rev",
    "createdAt",
    "updatedAt"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "id": {
      "$ref": "#/$defs/Id"
    },
    "siteId": {
      "$ref": "#/$defs/Id"
    },
    "kind": {
      "type": "string",
      "description": "What the file is, derived from the sniffed media type (never chosen by the client). `other` is allowed for external storage only.",
      "enum": [
        "image",
        "video",
        "audio",
        "document",
        "data",
        "other"
      ]
    },
    "mediaType": {
      "type": "string",
      "description": "MIME type of the stored bytes as sniffed by the server (RFC 6838, lower case, no parameters), e.g. image/webp, text/csv. Served as Content-Type.",
      "pattern": "^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$",
      "maxLength": 255
    },
    "bytes": {
      "type": "integer",
      "description": "Size of the stored bytes. For external files: the size the source reports or the uploader declares.",
      "minimum": 0
    },
    "sha256": {
      "$ref": "#/$defs/Sha256",
      "description": "SHA-256 of the stored bytes (lower-case hex): the blob key, the public URL prefix, the ETag and the checksum shown with downloads. Unique per site. For external files see `storage.checksum`."
    },
    "originalSha256": {
      "$ref": "#/$defs/Sha256",
      "description": "SHA-256 of the bytes as uploaded, present only when the server changed them (image metadata stripping)."
    },
    "slug": {
      "$ref": "#/$defs/Slug",
      "description": "File name in the public URL, without extension: /media/<sha256[0..16]>/<slug>.<ext>. May change; the old URL then answers 301 to the new one."
    },
    "storage": {
      "$ref": "#/$defs/AssetStorage"
    },
    "image": {
      "$ref": "#/$defs/AssetImage"
    },
    "title": {
      "type": "object",
      "description": "Display title per locale (download lists, library search).",
      "propertyNames": {
        "$ref": "#/$defs/Locale"
      },
      "minProperties": 1,
      "additionalProperties": {
        "type": "string",
        "minLength": 1,
        "maxLength": 300
      }
    },
    "alt": {
      "type": "object",
      "description": "Alternative text per locale. An `ImageRef.alt` that is not empty overrides it for one use.",
      "propertyNames": {
        "$ref": "#/$defs/Locale"
      },
      "minProperties": 1,
      "additionalProperties": {
        "type": "string",
        "minLength": 1,
        "maxLength": 500
      }
    },
    "decorative": {
      "type": "boolean",
      "description": "The image carries no information and renders with alt=\"\". Absent means false; the store never writes false."
    },
    "caption": {
      "type": "object",
      "description": "Caption per locale (plain text), the default for figures that show this asset.",
      "propertyNames": {
        "$ref": "#/$defs/Locale"
      },
      "minProperties": 1,
      "additionalProperties": {
        "type": "string",
        "minLength": 1,
        "maxLength": 1000
      }
    },
    "credit": {
      "type": "string",
      "description": "Who made it, as shown next to it (e.g. 'Photo: Ayşe Yılmaz').",
      "minLength": 1,
      "maxLength": 300
    },
    "license": {
      "$ref": "#/$defs/AssetLicense"
    },
    "status": {
      "type": "string",
      "description": "active: listed and pickable. retired: hidden from the library and pickers and cannot be newly referenced; existing references keep rendering.",
      "enum": [
        "active",
        "retired"
      ]
    },
    "uploadedBy": {
      "$ref": "#/$defs/Actor"
    },
    "source": {
      "$ref": "#/$defs/AssetSource"
    },
    "rev": {
      "$ref": "#/$defs/Revision"
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "updatedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "metadata": {
      "$ref": "#/$defs/Metadata"
    }
  },
  "$defs": {
    "Actor": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "kind",
        "id"
      ],
      "properties": {
        "kind": {
          "$ref": "#/$defs/ActorKind"
        },
        "id": {
          "$ref": "#/$defs/Id"
        },
        "name": {
          "type": "string",
          "maxLength": 200
        }
      }
    },
    "ActorKind": {
      "type": "string",
      "description": "Who performed an action. Humans and agents share one actor model so the policy engine treats them uniformly.",
      "enum": [
        "human",
        "agent",
        "system"
      ]
    },
    "AssetImage": {
      "type": "object",
      "description": "Intrinsic size and placeholders of an image. Present for every image stored as a blob.",
      "additionalProperties": false,
      "required": [
        "width",
        "height"
      ],
      "properties": {
        "width": {
          "type": "integer",
          "minimum": 1,
          "maximum": 100000
        },
        "height": {
          "type": "integer",
          "minimum": 1,
          "maximum": 100000
        },
        "animated": {
          "type": "boolean",
          "description": "Animated GIF or WebP: never resized or re-encoded. Absent means false; the store never writes false."
        },
        "blurhash": {
          "type": "string",
          "description": "BlurHash of the image for themes that decode it client-side.",
          "pattern": "^[0-9A-Za-z#$%*+,.:;=?@^_{|}~\\[\\]-]{6,100}$"
        },
        "lqip": {
          "type": "string",
          "description": "Low-quality placeholder: a raster data: URL of at most about 3 KB, shown while the image loads.",
          "pattern": "^data:image/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$",
          "maxLength": 4096
        },
        "color": {
          "type": "string",
          "description": "RFC-0028: the image's dominant colour, lower-case #rrggbb. Painted under the placeholder and in color-fill bars.",
          "pattern": "^#[0-9a-f]{6}$"
        },
        "alpha": {
          "type": "boolean",
          "enum": [
            true
          ],
          "description": "RFC-0028: the image may have transparent pixels (read from its header at ingest). Absent means opaque; transparent images never show the LQIP."
        },
        "focal": {
          "type": "object",
          "description": "RFC-0028: where the subject is, from the top-left corner as fractions of the width and height. Cover crops keep it in view.",
          "additionalProperties": false,
          "required": [
            "x",
            "y"
          ],
          "properties": {
            "x": {
              "type": "number",
              "minimum": 0,
              "maximum": 1
            },
            "y": {
              "type": "number",
              "minimum": 0,
              "maximum": 1
            }
          }
        }
      }
    },
    "AssetLicense": {
      "description": "Terms the asset may be reused under: an SPDX license expression or a license URL.",
      "oneOf": [
        {
          "type": "object",
          "title": "SpdxLicense",
          "additionalProperties": false,
          "required": [
            "kind",
            "id"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "spdx"
              ]
            },
            "id": {
              "type": "string",
              "description": "SPDX license identifier or simple expression, e.g. CC-BY-4.0, CC0-1.0, MIT OR Apache-2.0, LicenseRef-AllRightsReserved.",
              "pattern": "^[A-Za-z0-9][A-Za-z0-9.+-]*(?: (?:AND|OR|WITH) [A-Za-z0-9][A-Za-z0-9.+-]*)*$",
              "maxLength": 200
            }
          }
        },
        {
          "type": "object",
          "title": "UrlLicense",
          "additionalProperties": false,
          "required": [
            "kind",
            "url"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "url"
              ]
            },
            "url": {
              "$ref": "#/$defs/HttpsUrl"
            },
            "name": {
              "type": "string",
              "minLength": 1,
              "maxLength": 200
            }
          }
        }
      ]
    },
    "AssetSource": {
      "description": "How the asset came in. Immutable after create.",
      "oneOf": [
        {
          "type": "object",
          "title": "UploadSource",
          "description": "Bytes uploaded by a person (REST) or an agent (MCP upload_asset).",
          "additionalProperties": false,
          "required": [
            "kind"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "upload"
              ]
            },
            "filename": {
              "type": "string",
              "description": "Original file name as sent (never used as a storage key or served).",
              "pattern": "^[^/\\\\\\u0000-\\u001f\\u007f]+$",
              "minLength": 1,
              "maxLength": 255
            }
          }
        },
        {
          "type": "object",
          "title": "FetchSource",
          "description": "Bytes the server fetched from an https URL (MCP fetch_asset_url, Studio 'From URL') under the SSRF rules.",
          "additionalProperties": false,
          "required": [
            "kind",
            "url",
            "fetchedAt"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "fetch"
              ]
            },
            "url": {
              "$ref": "#/$defs/HttpsUrl"
            },
            "fetchedAt": {
              "$ref": "#/$defs/Timestamp"
            }
          }
        },
        {
          "type": "object",
          "title": "ImportSource",
          "description": "Created by a migration or importer (e.g. `cloudhal media import-urls` from an ImageRef.src).",
          "additionalProperties": false,
          "required": [
            "kind",
            "from"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "import"
              ]
            },
            "from": {
              "type": "string",
              "description": "The reference it was imported from: a URL or a site path.",
              "minLength": 1,
              "maxLength": 2048
            },
            "importer": {
              "$ref": "#/$defs/Slug"
            }
          }
        },
        {
          "type": "object",
          "title": "LinkSource",
          "description": "An external file registered by URL without copying its bytes (storage.kind external).",
          "additionalProperties": false,
          "required": [
            "kind"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "link"
              ]
            }
          }
        }
      ]
    },
    "AssetStorage": {
      "description": "Where the bytes live. `blob`: in this deployment's blob store (R2 or the filesystem) under the content-addressed key media/<siteId>/<sha256>, derived and never stored, so the node is portable between backends. `external`: elsewhere, linked rather than hosted (large research files on Zenodo or Hugging Face).",
      "oneOf": [
        {
          "type": "object",
          "title": "BlobStorage",
          "additionalProperties": false,
          "required": [
            "kind"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "blob"
              ]
            }
          }
        },
        {
          "type": "object",
          "title": "ExternalStorage",
          "additionalProperties": false,
          "required": [
            "kind",
            "url",
            "checksum"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "external"
              ]
            },
            "url": {
              "$ref": "#/$defs/HttpsUrl",
              "description": "Direct download URL of the file."
            },
            "landingPage": {
              "$ref": "#/$defs/HttpsUrl",
              "description": "Human page of the record the file belongs to (e.g. a Zenodo record or a Hugging Face dataset)."
            },
            "checksum": {
              "type": "string",
              "description": "How `sha256` was obtained. computed: the server or `cloudhal media verify` streamed the URL and hashed it. declared: given by the person who linked it, not verified (shown as such).",
              "enum": [
                "computed",
                "declared"
              ]
            },
            "verifiedAt": {
              "$ref": "#/$defs/Timestamp",
              "description": "When the URL last produced bytes with this SHA-256 (checksum `computed`)."
            }
          }
        }
      ]
    },
    "HttpsUrl": {
      "type": "string",
      "description": "Absolute https URL without credentials, whitespace or backslashes.",
      "pattern": "^https://[^\\s\\\\/?#@]+(?:[/?#][^\\s\\\\]*)?$",
      "maxLength": 2048
    },
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "Locale": {
      "type": "string",
      "description": "BCP 47 language tag, e.g. en, tr, en-US.",
      "pattern": "^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$"
    },
    "Metadata": {
      "type": "object",
      "description": "Free-form string-to-string map for extensions. Keys should be namespaced (e.g. cloudhal.source).",
      "additionalProperties": {
        "type": "string"
      }
    },
    "Revision": {
      "type": "integer",
      "description": "Monotonic per-node revision used for optimistic locking (compare-and-swap on write).",
      "minimum": 0
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Sha256": {
      "type": "string",
      "description": "Lower-case hex SHA-256 digest.",
      "pattern": "^[0-9a-f]{64}$"
    },
    "Slug": {
      "type": "string",
      "description": "Lower-case URL segment.",
      "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
      "minLength": 1,
      "maxLength": 128
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const MenuSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/menu.schema.json",
  "title": "Menu",
  "description": "A named navigation menu of a site (e.g. 'primary', 'footer', 'sidebar'): an ordered tree of items. Items point at pages, entries and terms by id, so renames and slug changes never break them; an item whose target is gone, retired or unpublished is hidden by the renderer, never rendered as a dead link (RFC-0003).",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "id",
    "siteId",
    "key",
    "maxDepth",
    "items",
    "rev",
    "createdAt",
    "updatedAt"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "id": {
      "$ref": "#/$defs/Id"
    },
    "siteId": {
      "$ref": "#/$defs/Id"
    },
    "key": {
      "$ref": "#/$defs/Slug",
      "description": "Where themes place the menu ('primary', 'footer', 'sidebar', …). Unique per site and immutable once created."
    },
    "maxDepth": {
      "type": "integer",
      "description": "Deepest level an item may sit at; top-level items are level 1. The store refuses deeper trees.",
      "minimum": 1,
      "maximum": 6
    },
    "items": {
      "type": "array",
      "description": "Top-level items in display order. Empty means the site deliberately shows no items here (a missing menu means the theme's derived default).",
      "items": {
        "$ref": "#/$defs/MenuItem"
      },
      "maxItems": 100
    },
    "rev": {
      "$ref": "#/$defs/Revision"
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "updatedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "metadata": {
      "$ref": "#/$defs/Metadata"
    }
  },
  "$defs": {
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "Locale": {
      "type": "string",
      "description": "BCP 47 language tag, e.g. en, tr, en-US.",
      "pattern": "^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$"
    },
    "MenuDisplay": {
      "type": "string",
      "description": "RFC-0025 25d (RFC-0003 amendment): how a top-level item with children opens in the header. `mega`: one wide panel, its children as columns (a group's children are the column's links).",
      "enum": [
        "mega"
      ]
    },
    "MenuItem": {
      "description": "One item, discriminated by `kind` (what it links to). Children, in display order, form the tree; an item has exactly one parent by construction, so the tree has no cycles.",
      "oneOf": [
        {
          "type": "object",
          "title": "PageMenuItem",
          "description": "Links to a page by id; the label falls back to the page title.",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "pageId"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "page"
              ]
            },
            "pageId": {
              "$ref": "#/$defs/Id"
            },
            "labels": {
              "$ref": "#/$defs/MenuLabels"
            },
            "display": {
              "$ref": "#/$defs/MenuDisplay"
            },
            "children": {
              "type": "array",
              "items": {
                "$ref": "#/$defs/MenuItem"
              },
              "minItems": 1,
              "maxItems": 100
            }
          }
        },
        {
          "type": "object",
          "title": "EntryMenuItem",
          "description": "Links to a content entry by id (at /<collection>/<slug>); the label falls back to the entry title.",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "entryId"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "contentEntry"
              ]
            },
            "entryId": {
              "$ref": "#/$defs/Id"
            },
            "labels": {
              "$ref": "#/$defs/MenuLabels"
            },
            "display": {
              "$ref": "#/$defs/MenuDisplay"
            },
            "children": {
              "type": "array",
              "items": {
                "$ref": "#/$defs/MenuItem"
              },
              "minItems": 1,
              "maxItems": 100
            }
          }
        },
        {
          "type": "object",
          "title": "TermMenuItem",
          "description": "Links to a term's archive by term id; the label falls back to the term name in the locale.",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "termId"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "term"
              ]
            },
            "termId": {
              "$ref": "#/$defs/Id"
            },
            "labels": {
              "$ref": "#/$defs/MenuLabels"
            },
            "display": {
              "$ref": "#/$defs/MenuDisplay"
            },
            "children": {
              "type": "array",
              "items": {
                "$ref": "#/$defs/MenuItem"
              },
              "minItems": 1,
              "maxItems": 100
            }
          }
        },
        {
          "type": "object",
          "title": "CollectionMenuItem",
          "description": "Links to the index of a content collection, wherever the theme serves it. Collections have no node and no title, so labels are required.",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "collection",
            "labels"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "collection"
              ]
            },
            "collection": {
              "$ref": "#/$defs/Slug"
            },
            "labels": {
              "$ref": "#/$defs/MenuLabels"
            },
            "display": {
              "$ref": "#/$defs/MenuDisplay"
            },
            "children": {
              "type": "array",
              "items": {
                "$ref": "#/$defs/MenuItem"
              },
              "minItems": 1,
              "maxItems": 100
            }
          }
        },
        {
          "type": "object",
          "title": "UrlMenuItem",
          "description": "Links to an external https URL. The host is ASCII (internationalised names in punycode) and carries no user-info, so a label cannot hide where the link goes.",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "href",
            "labels"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "url"
              ]
            },
            "href": {
              "type": "string",
              "pattern": "^https://[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::[0-9]{1,5})?(?:[/?#][^\\s\\\\\\x00-\\x1F\\x7F]*)?$",
              "maxLength": 2048
            },
            "newTab": {
              "type": "boolean",
              "description": "Open in a new tab (rendered with rel=\"noopener noreferrer\")."
            },
            "labels": {
              "$ref": "#/$defs/MenuLabels"
            },
            "display": {
              "$ref": "#/$defs/MenuDisplay"
            },
            "children": {
              "type": "array",
              "items": {
                "$ref": "#/$defs/MenuItem"
              },
              "minItems": 1,
              "maxItems": 100
            }
          }
        },
        {
          "type": "object",
          "title": "GroupMenuItem",
          "description": "A label without a link that holds other items: a dropdown parent or a sidebar section heading. Hidden when none of its children is shown.",
          "additionalProperties": false,
          "required": [
            "id",
            "kind",
            "labels",
            "children"
          ],
          "properties": {
            "id": {
              "$ref": "#/$defs/Id"
            },
            "kind": {
              "type": "string",
              "enum": [
                "group"
              ]
            },
            "labels": {
              "$ref": "#/$defs/MenuLabels"
            },
            "display": {
              "$ref": "#/$defs/MenuDisplay"
            },
            "children": {
              "type": "array",
              "items": {
                "$ref": "#/$defs/MenuItem"
              },
              "minItems": 1,
              "maxItems": 100
            }
          }
        }
      ]
    },
    "MenuLabels": {
      "type": "object",
      "description": "Item label per locale; plain text, no control characters or surrounding whitespace. A locale without a label falls back to the default locale's label, then to the target's own title or name.",
      "propertyNames": {
        "$ref": "#/$defs/Locale"
      },
      "minProperties": 1,
      "additionalProperties": {
        "type": "string",
        "minLength": 1,
        "maxLength": 100,
        "pattern": "^[^\\s\\x00-\\x1F\\x7F](?:[^\\x00-\\x1F\\x7F]*[^\\s\\x00-\\x1F\\x7F])?$"
      }
    },
    "Metadata": {
      "type": "object",
      "description": "Free-form string-to-string map for extensions. Keys should be namespaced (e.g. cloudhal.source).",
      "additionalProperties": {
        "type": "string"
      }
    },
    "Revision": {
      "type": "integer",
      "description": "Monotonic per-node revision used for optimistic locking (compare-and-swap on write).",
      "minimum": 0
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Slug": {
      "type": "string",
      "description": "Lower-case URL segment.",
      "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
      "minLength": 1,
      "maxLength": 128
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const AnalyticsEventSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/analytics-event.schema.json",
  "title": "AnalyticsEvent",
  "description": "One site analytics event as stored (RFC-0006): a page view or a Core Web Vitals sample reported by the site's first-party script, or a response the site Worker rendered itself (cache miss, redirect, 404, 410, 5xx). Written by the site Worker after it validated and enriched a beacon. The named fields are the columns of the local/self-host SQLite store; each one documents its fixed slot in a Workers Analytics Engine data point (index1 = siteId, blob1 = kind, blob2 = schemaVersion). Slots never move and new fields are only appended. Never carries an IP address, a user agent, a full referrer URL, a query string or a cookie.",
  "oneOf": [
    {
      "type": "object",
      "title": "AnalyticsPageviewEvent",
      "description": "A published page, article or archive was shown to a visitor (the site's script ran).",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "siteId",
        "timestamp",
        "path",
        "nodeId",
        "nodeKind",
        "channel",
        "entrance",
        "device",
        "browser",
        "os",
        "navType"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "pageview"
          ]
        },
        "siteId": {
          "$ref": "#/$defs/Id",
          "description": "WAE index1."
        },
        "timestamp": {
          "$ref": "#/$defs/Timestamp"
        },
        "path": {
          "$ref": "#/$defs/Path",
          "description": "WAE blob3. The published route the view resolved to; never a query string."
        },
        "nodeId": {
          "$ref": "#/$defs/Id",
          "description": "WAE blob4. The page, entry or term the server resolved the path to, so stats survive slug changes."
        },
        "nodeKind": {
          "$ref": "#/$defs/AnalyticsNodeKind"
        },
        "refHost": {
          "$ref": "#/$defs/AnalyticsHostname"
        },
        "channel": {
          "$ref": "#/$defs/AnalyticsChannel"
        },
        "utmSource": {
          "$ref": "#/$defs/AnalyticsUtmValue",
          "description": "WAE blob8."
        },
        "utmMedium": {
          "$ref": "#/$defs/AnalyticsUtmValue",
          "description": "WAE blob9."
        },
        "utmCampaign": {
          "$ref": "#/$defs/AnalyticsUtmValue",
          "description": "WAE blob10."
        },
        "country": {
          "$ref": "#/$defs/AnalyticsCountry"
        },
        "device": {
          "$ref": "#/$defs/AnalyticsDevice"
        },
        "browser": {
          "$ref": "#/$defs/AnalyticsBrowser"
        },
        "os": {
          "$ref": "#/$defs/AnalyticsOs"
        },
        "visitor": {
          "$ref": "#/$defs/AnalyticsVisitorHash"
        },
        "navType": {
          "$ref": "#/$defs/AnalyticsNavType"
        },
        "locale": {
          "$ref": "#/$defs/Locale",
          "description": "WAE blob17. Locale of the resolved node, not the visitor's Accept-Language."
        },
        "entrance": {
          "type": "boolean",
          "description": "WAE double1 (1 or 0). The view starts a visit: the referrer is empty or another site, and the navigation is not a reload, back/forward or restore."
        },
        "privacySignal": {
          "type": "boolean",
          "description": "WAE double10 (1 or 0). The beacon request carried Global Privacy Control (Sec-GPC: 1) or Do Not Track (DNT: 1), so no visitor hash was formed. Only this flag is kept, never which signal or any header. Absent means no signal (and on events written before the field existed)."
        }
      }
    },
    {
      "type": "object",
      "title": "AnalyticsVitalsEvent",
      "description": "Core Web Vitals of one sampled page view, measured by the site's own script and sent when the page is hidden. Code checks that at least one metric is present (the schema subset has no cross-property rules).",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "siteId",
        "timestamp",
        "path",
        "nodeId",
        "nodeKind",
        "device",
        "sampleOneIn"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "vitals"
          ]
        },
        "siteId": {
          "$ref": "#/$defs/Id",
          "description": "WAE index1."
        },
        "timestamp": {
          "$ref": "#/$defs/Timestamp"
        },
        "path": {
          "$ref": "#/$defs/Path",
          "description": "WAE blob3."
        },
        "nodeId": {
          "$ref": "#/$defs/Id",
          "description": "WAE blob4."
        },
        "nodeKind": {
          "$ref": "#/$defs/AnalyticsNodeKind"
        },
        "country": {
          "$ref": "#/$defs/AnalyticsCountry"
        },
        "device": {
          "$ref": "#/$defs/AnalyticsDevice"
        },
        "browser": {
          "$ref": "#/$defs/AnalyticsBrowser"
        },
        "lcp": {
          "$ref": "#/$defs/AnalyticsMillis",
          "description": "WAE double3. Largest Contentful Paint."
        },
        "inp": {
          "$ref": "#/$defs/AnalyticsMillis",
          "description": "WAE double4. Interaction to Next Paint."
        },
        "cls": {
          "type": "number",
          "description": "WAE double5, stored multiplied by 1000. Cumulative Layout Shift (unitless).",
          "minimum": 0,
          "maximum": 100
        },
        "ttfb": {
          "$ref": "#/$defs/AnalyticsMillis",
          "description": "WAE double6. Time to First Byte."
        },
        "fcp": {
          "$ref": "#/$defs/AnalyticsMillis",
          "description": "WAE double7. First Contentful Paint."
        },
        "sampleOneIn": {
          "$ref": "#/$defs/AnalyticsSampleOneIn"
        }
      }
    },
    {
      "type": "object",
      "title": "AnalyticsRenderEvent",
      "description": "The site Worker answered a request itself (a cache miss, redirect, 404, 410 or error). Cache hits never run the Worker, so these are not page views. The requested path is visitor-controlled text and is always shown as such.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "siteId",
        "timestamp",
        "path",
        "status",
        "device"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "render"
          ]
        },
        "siteId": {
          "$ref": "#/$defs/Id",
          "description": "WAE index1."
        },
        "timestamp": {
          "$ref": "#/$defs/Timestamp"
        },
        "path": {
          "$ref": "#/$defs/AnalyticsRequestPath"
        },
        "status": {
          "type": "integer",
          "description": "WAE double2. HTTP status the Worker answered with.",
          "minimum": 100,
          "maximum": 599
        },
        "nodeId": {
          "$ref": "#/$defs/Id",
          "description": "WAE blob4. The node rendered or redirected from, when the path resolved to one."
        },
        "nodeKind": {
          "$ref": "#/$defs/AnalyticsNodeKind"
        },
        "redirectTo": {
          "type": "string",
          "description": "WAE blob19. Target of a 301, 302 or 308: a site path or an https URL, without query string.",
          "pattern": "^(?:/|https://)[!-~]*$",
          "maxLength": 512
        },
        "refHost": {
          "$ref": "#/$defs/AnalyticsHostname"
        },
        "refPath": {
          "$ref": "#/$defs/Path",
          "description": "WAE blob20. Same-site referrers only: the page that linked here, which finds broken internal links."
        },
        "country": {
          "$ref": "#/$defs/AnalyticsCountry"
        },
        "device": {
          "$ref": "#/$defs/AnalyticsDevice"
        },
        "crawler": {
          "$ref": "#/$defs/AnalyticsCrawlerName"
        },
        "renderMs": {
          "$ref": "#/$defs/AnalyticsMillis",
          "description": "WAE double8. Time the Worker spent answering."
        },
        "sampleOneIn": {
          "$ref": "#/$defs/AnalyticsSampleOneIn"
        }
      }
    }
  ],
  "$defs": {
    "AnalyticsBrowser": {
      "type": "string",
      "description": "WAE blob13. Browser family, without version.",
      "enum": [
        "chrome",
        "edge",
        "firefox",
        "safari",
        "samsung",
        "opera",
        "other"
      ]
    },
    "AnalyticsChannel": {
      "type": "string",
      "description": "WAE blob7. Where the view came from, classified by the server from the referrer host and utm_medium; internal = another page of this site.",
      "enum": [
        "direct",
        "internal",
        "search",
        "social",
        "ai",
        "email",
        "paid",
        "referral"
      ]
    },
    "AnalyticsCountry": {
      "type": "string",
      "description": "WAE blob11. ISO 3166-1 alpha-2 country from Cloudflare's request.cf.country (XX unknown, T1 Tor). Never a city or region.",
      "pattern": "^[A-Z][A-Z0-9]$"
    },
    "AnalyticsCrawlerName": {
      "type": "string",
      "description": "WAE blob18. A known crawler or agent, identified from Cloudflare's verified-bot signals when present and otherwise from the user agent (e.g. googlebot, gptbot, claude-user, signed-agent). The list and each name's class (search, AI, agent acting for a person, social, monitor) live in code. Analytics only: it never decides access.",
      "pattern": "^[a-z0-9][a-z0-9-]{0,31}$"
    },
    "AnalyticsDevice": {
      "type": "string",
      "description": "WAE blob12. Device class derived from the user agent and client hints, neither of which is stored.",
      "enum": [
        "desktop",
        "mobile",
        "tablet",
        "bot",
        "unknown"
      ]
    },
    "AnalyticsHostname": {
      "type": "string",
      "description": "WAE blob6. Host of an external referrer: lower case, without www., port, path or query.",
      "pattern": "^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$",
      "maxLength": 253
    },
    "AnalyticsMillis": {
      "type": "integer",
      "description": "Whole milliseconds (the server rounds), capped at ten minutes.",
      "minimum": 0,
      "maximum": 600000
    },
    "AnalyticsNavType": {
      "type": "string",
      "description": "WAE blob16. How the page was reached; restore = back/forward cache.",
      "enum": [
        "navigate",
        "reload",
        "back_forward",
        "prerender",
        "restore"
      ]
    },
    "AnalyticsNodeKind": {
      "type": "string",
      "description": "WAE blob5. The kind of node the path resolved to.",
      "enum": [
        "page",
        "entry",
        "archive"
      ]
    },
    "AnalyticsOs": {
      "type": "string",
      "description": "WAE blob14. Operating system family, without version.",
      "enum": [
        "windows",
        "macos",
        "ios",
        "android",
        "linux",
        "chromeos",
        "other"
      ]
    },
    "AnalyticsRequestPath": {
      "type": "string",
      "description": "WAE blob3. The requested path as received: percent-encoded printable ASCII, without query string or fragment, cut to 256 characters.",
      "pattern": "^/[!-~]*$",
      "maxLength": 256
    },
    "AnalyticsSampleOneIn": {
      "type": "integer",
      "description": "WAE double9. One in this many events of this kind was recorded (vitals sampling; render events under a flood); 1 = every event. Counts weight each event by this number. An integer, so a rate never suffers rounding.",
      "minimum": 1,
      "maximum": 1000
    },
    "AnalyticsUtmValue": {
      "type": "string",
      "description": "A normalised UTM value: lower case, a small alphabet, at most 64 characters. Values that do not fit are dropped, never stored as free text.",
      "pattern": "^[a-z0-9][a-z0-9._+-]{0,63}$"
    },
    "AnalyticsVisitorHash": {
      "type": "string",
      "description": "WAE blob15. Present only when the site owner turned on unique visitors and the request carried no GPC or DNT signal: the first 64 bits of SHA-256(dailySalt ‖ siteId ‖ ip ‖ userAgent) in hex. The salt is random, lives for one UTC day and is then deleted, so the hash can neither be recomputed nor linked across days.",
      "pattern": "^[0-9a-f]{16}$"
    },
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "Locale": {
      "type": "string",
      "description": "BCP 47 language tag, e.g. en, tr, en-US.",
      "pattern": "^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$"
    },
    "Path": {
      "type": "string",
      "description": "Absolute URL path of a route the site owns: starts with '/', lower-case slug segments, no trailing slash except root.",
      "pattern": "^/(?:[a-z0-9]+(?:-[a-z0-9]+)*(?:/[a-z0-9]+(?:-[a-z0-9]+)*)*)?$",
      "maxLength": 1024
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const AnalyticsBeaconSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/analytics-beacon.schema.json",
  "title": "AnalyticsBeacon",
  "description": "What a site's first-party analytics script sends to POST /__cloudhal/e (RFC-0006): JSON as text/plain, at most 2 KB. Everything in it is untrusted. The server keeps a beacon only after the same-origin, bot and rate checks, normalises the path and resolves it to a published route, reduces the referrer to a host, normalises UTM values, and derives everything else (node, country, device, visitor) itself. The script never sends an identifier, a cookie or a full URL.",
  "oneOf": [
    {
      "type": "object",
      "title": "AnalyticsPageviewBeacon",
      "description": "Sent once per page view, when the page is first visible (after prerendering, and again on a back/forward cache restore).",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "path"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "pageview"
          ]
        },
        "path": {
          "$ref": "#/$defs/BeaconPath"
        },
        "referrer": {
          "type": "string",
          "description": "The host of document.referrer only (the script drops scheme, path and query); empty or absent for direct visits.",
          "maxLength": 253
        },
        "utmSource": {
          "$ref": "#/$defs/BeaconUtm"
        },
        "utmMedium": {
          "$ref": "#/$defs/BeaconUtm"
        },
        "utmCampaign": {
          "$ref": "#/$defs/BeaconUtm"
        },
        "navType": {
          "type": "string",
          "enum": [
            "navigate",
            "reload",
            "back_forward",
            "prerender",
            "restore"
          ]
        }
      }
    },
    {
      "type": "object",
      "title": "AnalyticsVitalsBeacon",
      "description": "Sent once, when a sampled page view is hidden, with the Core Web Vitals measured so far.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "path",
        "sampleOneIn"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "vitals"
          ]
        },
        "path": {
          "$ref": "#/$defs/BeaconPath"
        },
        "lcp": {
          "$ref": "#/$defs/BeaconMillis"
        },
        "inp": {
          "$ref": "#/$defs/BeaconMillis"
        },
        "cls": {
          "type": "number",
          "minimum": 0,
          "maximum": 100
        },
        "ttfb": {
          "$ref": "#/$defs/BeaconMillis"
        },
        "fcp": {
          "$ref": "#/$defs/BeaconMillis"
        },
        "sampleOneIn": {
          "type": "integer",
          "description": "The vitals sampling the script was served with (one page view in N); the server checks it against the site's setting.",
          "minimum": 1,
          "maximum": 1000
        }
      }
    }
  ],
  "$defs": {
    "BeaconMillis": {
      "type": "number",
      "minimum": 0,
      "maximum": 600000
    },
    "BeaconPath": {
      "type": "string",
      "description": "location.pathname as the browser reports it (no query string, no fragment).",
      "pattern": "^/[^?#\\s]*$",
      "maxLength": 1024
    },
    "BeaconUtm": {
      "type": "string",
      "description": "A raw utm_* value from the page URL; the server lower-cases it and drops it unless it fits the stored alphabet.",
      "minLength": 1,
      "maxLength": 128
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    }
  }
} as const;

export const CommentSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/comment.schema.json",
  "title": "Comment",
  "description": "A reader comment on a published content entry, as stored in D1 (outside the site graph), returned to people and agents, and exported (RFC-0007). It is not a graph node: it never enters a snapshot, a diff or a site bundle, and a content rollback never changes it. The record carries no personal data beyond the display name the commenter chose: an email address, an IP address or its hash, a user agent and a proof-of-work challenge live in separate columns and tables that this contract cannot express (additionalProperties: false), so no reader of the contract — Studio lists, MCP tools, exports — can leak them. Text is plain text; renderers escape it and turn only https links into anchors with rel=\"ugc nofollow noopener noreferrer\".",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "id",
    "siteId",
    "nodeId",
    "source",
    "author",
    "status",
    "createdAt",
    "rev"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "id": {
      "$ref": "#/$defs/CommentId"
    },
    "siteId": {
      "$ref": "#/$defs/Id"
    },
    "nodeId": {
      "$ref": "#/$defs/Id",
      "description": "The content entry the comment belongs to, by id, so threads survive slug changes (RFC-0002)."
    },
    "parentId": {
      "$ref": "#/$defs/CommentId",
      "description": "The comment this one is nested under for display. Absent for a top-level comment. In v1 the tree is two levels deep: a parent is always top-level, and a reply to a reply is nested under the same top-level comment with `inReplyToId` pointing at the comment it answers."
    },
    "inReplyToId": {
      "$ref": "#/$defs/CommentId",
      "description": "The comment this one answers when that is not `parentId` itself (a reply to a reply). Only with `parentId`, in the same thread."
    },
    "source": {
      "type": "string",
      "description": "Where the comment came from: `native` (the site's own form or Studio), `import` (an importer; see `origin`). `webmention` and `activitypub` are reserved for later RFCs and are refused by v1 writers.",
      "enum": [
        "native",
        "import",
        "webmention",
        "activitypub"
      ]
    },
    "origin": {
      "$ref": "#/$defs/CommentOrigin"
    },
    "author": {
      "$ref": "#/$defs/CommentAuthor"
    },
    "body": {
      "$ref": "#/$defs/CommentBody"
    },
    "status": {
      "$ref": "#/$defs/CommentStatus"
    },
    "labels": {
      "type": "array",
      "description": "Advisory labels from rules, classifiers, agents and people. Labels never change what readers see; only a status change does.",
      "items": {
        "$ref": "#/$defs/CommentLabel"
      },
      "maxItems": 32
    },
    "moderation": {
      "$ref": "#/$defs/CommentModeration"
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "editedAt": {
      "$ref": "#/$defs/Timestamp",
      "description": "Set when the text changed after it was first stored (v1.1 edit window; staff replies edited in Studio)."
    },
    "rev": {
      "$ref": "#/$defs/Revision"
    }
  },
  "$defs": {
    "Actor": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "kind",
        "id"
      ],
      "properties": {
        "kind": {
          "$ref": "#/$defs/ActorKind"
        },
        "id": {
          "$ref": "#/$defs/Id"
        },
        "name": {
          "type": "string",
          "maxLength": 200
        }
      }
    },
    "ActorKind": {
      "type": "string",
      "description": "Who performed an action. Humans and agents share one actor model so the policy engine treats them uniformly.",
      "enum": [
        "human",
        "agent",
        "system"
      ]
    },
    "CommentAuthor": {
      "description": "Who wrote the comment, discriminated by `kind`. There is deliberately no email, address or account handle here.",
      "oneOf": [
        {
          "type": "object",
          "title": "GuestCommentAuthor",
          "description": "A guest: only the display name they typed. Guest comments are always held for moderation in v1.",
          "additionalProperties": false,
          "required": [
            "kind",
            "name"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "guest"
              ]
            },
            "name": {
              "$ref": "#/$defs/CommentDisplayName"
            }
          }
        },
        {
          "type": "object",
          "title": "ReaderCommentAuthor",
          "description": "A verified reader (v1.1: email code or magic link on the site's own host). `readerId` is the site's reader account id, never the email.",
          "additionalProperties": false,
          "required": [
            "kind",
            "readerId",
            "name"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "reader"
              ]
            },
            "readerId": {
              "$ref": "#/$defs/Id"
            },
            "name": {
              "$ref": "#/$defs/CommentDisplayName"
            }
          }
        },
        {
          "type": "object",
          "title": "StaffCommentAuthor",
          "description": "A reply on the site's behalf. It is always attributed to a person (`personId` is a staff actor id, `user_…`): an agent may draft the text (`draftedBy`), but a person approved it. `draftedBy` names the agent that drafted the text, when one did (shown in Studio and the audit, not on the public page).",
          "additionalProperties": false,
          "required": [
            "kind",
            "personId",
            "name",
            "badge"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "staff"
              ]
            },
            "personId": {
              "type": "string",
              "description": "The person who wrote or approved the reply.",
              "pattern": "^user_[A-Za-z0-9]{6,32}$"
            },
            "name": {
              "$ref": "#/$defs/CommentDisplayName"
            },
            "badge": {
              "type": "string",
              "description": "What the public page shows next to the name: `author` when the person wrote the entry, otherwise `team`.",
              "enum": [
                "author",
                "team"
              ]
            },
            "draftedBy": {
              "$ref": "#/$defs/Actor"
            }
          }
        },
        {
          "type": "object",
          "title": "ErasedCommentAuthor",
          "description": "The commenter's identity was erased on request (RFC-0007 privacy model). Pages show a localised \"Anonymous\".",
          "additionalProperties": false,
          "required": [
            "kind"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "erased"
              ]
            }
          }
        }
      ]
    },
    "CommentBody": {
      "type": "object",
      "description": "The comment text. v1 has only `text`: plain text with line breaks, no markup. A later RFC may add a restricted Markdown format. Absent only when the text was deleted (status `deleted`, or an erasure that removed the text); the record then stays as a tombstone while approved replies hang under it.",
      "additionalProperties": false,
      "required": [
        "format",
        "text"
      ],
      "properties": {
        "format": {
          "type": "string",
          "enum": [
            "text"
          ]
        },
        "text": {
          "type": "string",
          "description": "NFC-normalised, CRLF turned into LF, trimmed: 1 to 5,000 characters. Tabs and line feeds are the only control characters allowed; bidirectional overrides are refused so a comment cannot disguise itself in Studio.",
          "minLength": 1,
          "maxLength": 5000,
          "pattern": "^[^\\x00-\\x08\\x0B-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]+$"
        }
      }
    },
    "CommentDisplayName": {
      "type": "string",
      "description": "Plain text chosen by the commenter (or the staff member's name), NFC-normalised and trimmed by the server: 1 to 80 characters, no control characters, no bidirectional overrides, no surrounding whitespace.",
      "minLength": 1,
      "maxLength": 80,
      "pattern": "^[^\\s\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069](?:[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*[^\\s\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069])?$"
    },
    "CommentId": {
      "type": "string",
      "description": "A comment id: `cmt_` and 6 to 32 letters or digits.",
      "pattern": "^cmt_[A-Za-z0-9]{6,32}$"
    },
    "CommentLabel": {
      "type": "object",
      "description": "An advisory label. `rule` labels come from the submission pipeline (word lists, link count, instruction-like text); `classifier` from an opt-in classifier (Workers AI, Akismet); `agent` from `label_comments`; `person` from Studio. `by` is the agent or person that set it (absent for rules and classifiers).",
      "additionalProperties": false,
      "required": [
        "label",
        "source",
        "at"
      ],
      "properties": {
        "label": {
          "type": "string",
          "enum": [
            "spam-suspect",
            "toxic",
            "off-topic",
            "question",
            "needs-reply",
            "praise",
            "personal-data",
            "links",
            "watch-word",
            "instruction-like"
          ]
        },
        "source": {
          "type": "string",
          "enum": [
            "rule",
            "classifier",
            "agent",
            "person"
          ]
        },
        "by": {
          "$ref": "#/$defs/Actor"
        },
        "confidence": {
          "type": "integer",
          "description": "0 to 100, when the source reports one.",
          "minimum": 0,
          "maximum": 100
        },
        "at": {
          "$ref": "#/$defs/Timestamp"
        }
      }
    },
    "CommentModeration": {
      "type": "object",
      "description": "The latest moderation decision, kept as a statement of reasons (EU DSA Art. 17). The full history is in `comment_events`. Approvals are always a person's decision; agents may only hide, mark as spam or hold.",
      "additionalProperties": false,
      "required": [
        "action",
        "actor",
        "at",
        "automated"
      ],
      "properties": {
        "action": {
          "type": "string",
          "enum": [
            "approve",
            "hide",
            "spam",
            "hold",
            "restore",
            "delete",
            "erase"
          ]
        },
        "actor": {
          "$ref": "#/$defs/Actor"
        },
        "at": {
          "$ref": "#/$defs/Timestamp"
        },
        "reasonCode": {
          "type": "string",
          "description": "Required by writers for hide, spam, delete and erase.",
          "enum": [
            "spam",
            "abuse",
            "off-topic",
            "personal-data",
            "illegal-content",
            "legal-order",
            "author-request",
            "erasure-request",
            "duplicate",
            "other"
          ]
        },
        "note": {
          "type": "string",
          "description": "Free text from the moderator, plain text, at most 500 characters.",
          "maxLength": 500,
          "pattern": "^[^\\x00-\\x08\\x0B-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$"
        },
        "automated": {
          "type": "boolean",
          "description": "True when the decision was taken without a person (an agent, a rule or a ban), as a statement of reasons must say."
        }
      }
    },
    "CommentOrigin": {
      "type": "object",
      "description": "For imported comments: the system and its id, so importers are idempotent.",
      "additionalProperties": false,
      "required": [
        "system",
        "id"
      ],
      "properties": {
        "system": {
          "type": "string",
          "enum": [
            "cloudhal",
            "disqus",
            "wordpress"
          ]
        },
        "id": {
          "type": "string",
          "description": "The comment's id in that system: printable ASCII, at most 200 characters.",
          "minLength": 1,
          "maxLength": 200,
          "pattern": "^[!-~]+$"
        }
      }
    },
    "CommentStatus": {
      "type": "string",
      "description": "Lifecycle. `pending` waits for a person (every guest comment starts here); `approved` is public; `hidden` is withdrawn and reversible; `spam` is never shown and is deleted after the retention period; `deleted` is a soft delete, hard-deleted after the retention period unless approved replies keep it as a tombstone.",
      "enum": [
        "pending",
        "approved",
        "hidden",
        "spam",
        "deleted"
      ]
    },
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "Revision": {
      "type": "integer",
      "description": "Monotonic per-node revision used for optimistic locking (compare-and-swap on write).",
      "minimum": 0
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const CommentSubmissionSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/comment-submission.schema.json",
  "title": "CommentSubmission",
  "description": "What a browser may send to the site Worker's comment endpoints (RFC-0007): `POST /__cloudhal/comments` (a comment) and `POST /__cloudhal/comments/report` (a report). Forms post application/x-www-form-urlencoded and the comments module posts JSON; the server builds this object from either (the endpoint sets `kind`, the server sets `schemaVersion`) and checks it with the precompiled validator before anything else reads it. Everything in it is untrusted. It is loose where the server normalises (it trims, NFC-normalises and re-checks text against the stored Comment contract) and strict where a browser has no business sending something: there is no field for a status, a site, an author kind, a label, an IP address or anything the server derives itself.",
  "oneOf": [
    {
      "type": "object",
      "title": "CommentPostSubmission",
      "description": "A new comment or a reply.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "nodeId",
        "name",
        "body"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "comment"
          ]
        },
        "nodeId": {
          "$ref": "#/$defs/Id",
          "description": "The entry commented on. The server accepts it only for a published entry with an open thread, and works out the page to return to itself."
        },
        "parentId": {
          "$ref": "#/$defs/SubmissionCommentId",
          "description": "The comment replied to; it must be approved and in the same thread. The server decides `parentId`/`inReplyToId` of the stored comment."
        },
        "name": {
          "type": "string",
          "description": "The display name as typed (the form says it is shown publicly).",
          "minLength": 1,
          "maxLength": 200
        },
        "email": {
          "type": "string",
          "description": "Optional and never shown. Kept only for moderation, erasure and export requests (v1.1: reply notifications after double opt-in).",
          "maxLength": 254,
          "pattern": "^[^\\s@\\x00-\\x1F\\x7F]{1,64}@[^\\s@\\x00-\\x1F\\x7F]{1,189}$"
        },
        "body": {
          "type": "string",
          "description": "The comment as typed; the server trims and normalises it, then requires 2 to 5,000 characters.",
          "minLength": 1,
          "maxLength": 20000
        },
        "challenge": {
          "$ref": "#/$defs/SubmissionChallenge"
        },
        "solution": {
          "$ref": "#/$defs/SubmissionSolution"
        },
        "turnstileToken": {
          "$ref": "#/$defs/SubmissionTurnstileToken"
        },
        "website": {
          "$ref": "#/$defs/SubmissionHoneypot"
        }
      }
    },
    {
      "type": "object",
      "title": "CommentReportSubmission",
      "description": "A reader's notice that a comment breaks the site's rules or the law (EU DSA Art. 16). A report never hides anything by itself: it puts the comment in front of a person.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "commentId",
        "reason"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "report"
          ]
        },
        "commentId": {
          "$ref": "#/$defs/SubmissionCommentId"
        },
        "reason": {
          "type": "string",
          "enum": [
            "spam",
            "abuse",
            "personal-data",
            "illegal-content",
            "other"
          ]
        },
        "details": {
          "type": "string",
          "description": "Why, as typed; at most 1,000 characters after normalising.",
          "maxLength": 4000
        },
        "email": {
          "type": "string",
          "description": "Optional, never shown: where the site may answer the notice.",
          "maxLength": 254,
          "pattern": "^[^\\s@\\x00-\\x1F\\x7F]{1,64}@[^\\s@\\x00-\\x1F\\x7F]{1,189}$"
        },
        "challenge": {
          "$ref": "#/$defs/SubmissionChallenge"
        },
        "solution": {
          "$ref": "#/$defs/SubmissionSolution"
        },
        "turnstileToken": {
          "$ref": "#/$defs/SubmissionTurnstileToken"
        },
        "website": {
          "$ref": "#/$defs/SubmissionHoneypot"
        }
      }
    }
  ],
  "$defs": {
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "SubmissionChallenge": {
      "type": "string",
      "description": "The signed proof-of-work challenge from `GET /__cloudhal/comments/challenge`, as issued (base64url segments joined by dots).",
      "minLength": 16,
      "maxLength": 512,
      "pattern": "^[A-Za-z0-9_-]+(?:\\.[A-Za-z0-9_-]+)*$"
    },
    "SubmissionCommentId": {
      "type": "string",
      "pattern": "^cmt_[A-Za-z0-9]{6,32}$"
    },
    "SubmissionHoneypot": {
      "type": "string",
      "description": "A field people never see. The schema accepts any short value so that a filled honeypot gets the same answer as a real submission (\"held for moderation\") and nothing is stored.",
      "maxLength": 2048
    },
    "SubmissionSolution": {
      "type": "string",
      "description": "The counter that solves the challenge, in decimal.",
      "pattern": "^(?:0|[1-9][0-9]{0,15})$"
    },
    "SubmissionTurnstileToken": {
      "type": "string",
      "description": "Cloudflare Turnstile's response token, when the site turned Turnstile on.",
      "minLength": 1,
      "maxLength": 2048
    }
  }
} as const;

export const ReleaseSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/release.schema.json",
  "title": "Release",
  "description": "A scheduled content change set (RFC-0008): node versions pinned by id, rev and content hash, applied on top of whatever is live at the release's time. A single scheduled publish is a one-item release. Each item records the version that was live when the release was pinned (`base`); if a pinned node or its live base changed before the release runs, the release is held as a conflict instead of overwriting anything. A person's approval is bound to `hash` (`rl1:`), which digests the items only, so a person may move an approved release without re-approving it while an agent's move or any content change voids the approval. Releases live in D1 next to the graph; they are not graph nodes, never enter a snapshot and are not part of site bundles.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "id",
    "siteId",
    "items",
    "state",
    "hash",
    "createdBy",
    "createdAt",
    "updatedAt",
    "rev"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "id": {
      "$ref": "#/$defs/ReleaseId"
    },
    "siteId": {
      "$ref": "#/$defs/Id"
    },
    "title": {
      "type": "string",
      "description": "Optional name shown in Studio (\"Election night\"). A one-item release without a title is shown under its entry's or page's title.",
      "minLength": 1,
      "maxLength": 200,
      "pattern": "^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]+$"
    },
    "items": {
      "type": "array",
      "description": "The pinned changes, at most one per node. A release never contains the site node: site settings, domains and structure are published the ordinary way.",
      "items": {
        "$ref": "#/$defs/ReleaseItem"
      },
      "minItems": 1,
      "maxItems": 100
    },
    "when": {
      "$ref": "#/$defs/ReleaseWhen"
    },
    "state": {
      "$ref": "#/$defs/ReleaseState"
    },
    "hash": {
      "$ref": "#/$defs/ReleaseHash"
    },
    "approval": {
      "$ref": "#/$defs/ReleaseApproval"
    },
    "outcome": {
      "$ref": "#/$defs/ReleaseOutcome"
    },
    "createdBy": {
      "$ref": "#/$defs/Actor"
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "updatedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "rev": {
      "$ref": "#/$defs/Revision"
    },
    "metadata": {
      "$ref": "#/$defs/Metadata"
    }
  },
  "$defs": {
    "Actor": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "kind",
        "id"
      ],
      "properties": {
        "kind": {
          "$ref": "#/$defs/ActorKind"
        },
        "id": {
          "$ref": "#/$defs/Id"
        },
        "name": {
          "type": "string",
          "maxLength": 200
        }
      }
    },
    "ActorKind": {
      "type": "string",
      "description": "Who performed an action. Humans and agents share one actor model so the policy engine treats them uniformly.",
      "enum": [
        "human",
        "agent",
        "system"
      ]
    },
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "LocalDateTime": {
      "type": "string",
      "description": "A wall-clock date and time without an offset, to the minute (YYYY-MM-DDTHH:mm), as a person entered it; always paired with a TimeZone (RFC-0008).",
      "pattern": "^[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])T(?:[01][0-9]|2[0-3]):[0-5][0-9]$"
    },
    "Metadata": {
      "type": "object",
      "description": "Free-form string-to-string map for extensions. Keys should be namespaced (e.g. cloudhal.source).",
      "additionalProperties": {
        "type": "string"
      }
    },
    "ReleaseApproval": {
      "description": "Why the release may run, discriminated by `kind`.",
      "oneOf": [
        {
          "type": "object",
          "title": "ReleasePersonApproval",
          "description": "A person approved these items (bound to `hash`) for `executeAt`, either by deciding an agent's request (`approvalId`) or by scheduling it themselves. The person's rights are checked again when the release runs.",
          "additionalProperties": false,
          "required": [
            "kind",
            "by",
            "at"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "person"
              ]
            },
            "by": {
              "$ref": "#/$defs/ReleasePerson"
            },
            "at": {
              "$ref": "#/$defs/Timestamp"
            },
            "executeAt": {
              "$ref": "#/$defs/Timestamp"
            },
            "approvalId": {
              "$ref": "#/$defs/Id"
            }
          }
        },
        {
          "type": "object",
          "title": "ReleaseAutoApproval",
          "description": "An agent key in `auto` mode scheduled a low-risk release without a person (ADR-0015). Valid only while the release runs before `windowEnds`: the end of the key's elevation, or 24 hours after scheduling, whichever comes first.",
          "additionalProperties": false,
          "required": [
            "kind",
            "by",
            "keyId",
            "at",
            "windowEnds"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "auto"
              ]
            },
            "by": {
              "$ref": "#/$defs/Actor"
            },
            "keyId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{6,64}$"
            },
            "at": {
              "$ref": "#/$defs/Timestamp"
            },
            "windowEnds": {
              "$ref": "#/$defs/Timestamp"
            }
          }
        }
      ]
    },
    "ReleaseConflict": {
      "type": "object",
      "description": "A node whose live version was not the pinned base when the release ran. `expected` absent: the node was not expected to be live; `found` absent: it was not live.",
      "additionalProperties": false,
      "required": [
        "nodeId"
      ],
      "properties": {
        "nodeId": {
          "$ref": "#/$defs/Id"
        },
        "expected": {
          "$ref": "#/$defs/ReleaseNodeVersion"
        },
        "found": {
          "$ref": "#/$defs/ReleaseNodeVersion"
        }
      }
    },
    "ReleaseHash": {
      "type": "string",
      "description": "`rl1:` and the lower-case hex SHA-256 of the release's canonical item lines (site id, then one line per item sorted by node id: kind, node id, target and base versions). The prefix keeps it apart from the graph state hash and from comment bindings (`cm1:`); approvals store it as their state.",
      "pattern": "^rl1:[0-9a-f]{64}$"
    },
    "ReleaseId": {
      "type": "string",
      "description": "A release id: `rel_` and 6 to 32 letters or digits.",
      "pattern": "^rel_[A-Za-z0-9]{6,32}$"
    },
    "ReleaseItem": {
      "description": "One pinned change, discriminated by `kind`.",
      "oneOf": [
        {
          "type": "object",
          "title": "ReleaseSetItem",
          "description": "Make `target` the live version of the node. `base` is the version that was live when the item was pinned; absent when the node was not live (a new entry or page).",
          "additionalProperties": false,
          "required": [
            "kind",
            "nodeId",
            "nodeKind",
            "target"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "set"
              ]
            },
            "nodeId": {
              "$ref": "#/$defs/Id"
            },
            "nodeKind": {
              "$ref": "#/$defs/ReleaseNodeKind"
            },
            "target": {
              "$ref": "#/$defs/ReleaseNodeVersion"
            },
            "base": {
              "$ref": "#/$defs/ReleaseNodeVersion"
            }
          }
        },
        {
          "type": "object",
          "title": "ReleaseRemoveItem",
          "description": "Take the node out of the live snapshot. `base` is the live version that is removed.",
          "additionalProperties": false,
          "required": [
            "kind",
            "nodeId",
            "nodeKind",
            "base"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "remove"
              ]
            },
            "nodeId": {
              "$ref": "#/$defs/Id"
            },
            "nodeKind": {
              "$ref": "#/$defs/ReleaseNodeKind"
            },
            "base": {
              "$ref": "#/$defs/ReleaseNodeVersion"
            }
          }
        }
      ]
    },
    "ReleaseNodeKind": {
      "type": "string",
      "description": "Kinds of graph node a release may carry. The site node is never one of them.",
      "enum": [
        "page",
        "contentEntry",
        "taxonomy",
        "term",
        "redirect",
        "menu",
        "asset"
      ]
    },
    "ReleaseNodeVersion": {
      "type": "object",
      "description": "One version of a node: its revision and the SHA-256 of its canonical JSON, whose body the blob store keeps under `nodes/<hash>.json`.",
      "additionalProperties": false,
      "required": [
        "rev",
        "hash"
      ],
      "properties": {
        "rev": {
          "$ref": "#/$defs/Revision"
        },
        "hash": {
          "type": "string",
          "pattern": "^[0-9a-f]{64}$"
        }
      }
    },
    "ReleaseOutcome": {
      "description": "What happened when the release was due, discriminated by `kind` (it matches the terminal `state`).",
      "oneOf": [
        {
          "type": "object",
          "title": "ReleasePublishedOutcome",
          "description": "Applied: `snapshotId` is the new live snapshot (reason `scheduled`), composed from `baseSnapshotId` and the items. `purge` says how the edge cache followed.",
          "additionalProperties": false,
          "required": [
            "kind",
            "runId",
            "at",
            "snapshotId",
            "baseSnapshotId",
            "latenessSeconds",
            "purge"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "published"
              ]
            },
            "runId": {
              "$ref": "#/$defs/Id"
            },
            "at": {
              "$ref": "#/$defs/Timestamp"
            },
            "snapshotId": {
              "$ref": "#/$defs/Id"
            },
            "baseSnapshotId": {
              "$ref": "#/$defs/Id"
            },
            "latenessSeconds": {
              "type": "integer",
              "minimum": 0
            },
            "purge": {
              "type": "string",
              "enum": [
                "tags",
                "everything",
                "deferred",
                "failed",
                "none"
              ]
            }
          }
        },
        {
          "type": "object",
          "title": "ReleaseConflictOutcome",
          "description": "Held: these nodes changed since the release was pinned. Nothing was published.",
          "additionalProperties": false,
          "required": [
            "kind",
            "at",
            "conflicts"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "conflict"
              ]
            },
            "runId": {
              "$ref": "#/$defs/Id"
            },
            "at": {
              "$ref": "#/$defs/Timestamp"
            },
            "conflicts": {
              "type": "array",
              "items": {
                "$ref": "#/$defs/ReleaseConflict"
              },
              "minItems": 1,
              "maxItems": 100
            }
          }
        },
        {
          "type": "object",
          "title": "ReleaseFailedOutcome",
          "description": "Refused at run time; nothing was published.",
          "additionalProperties": false,
          "required": [
            "kind",
            "at",
            "code"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "failed"
              ]
            },
            "runId": {
              "$ref": "#/$defs/Id"
            },
            "at": {
              "$ref": "#/$defs/Timestamp"
            },
            "code": {
              "type": "string",
              "enum": [
                "dependency_missing",
                "invalid_snapshot",
                "site_missing",
                "node_body_missing",
                "store_error"
              ]
            },
            "message": {
              "type": "string",
              "maxLength": 500,
              "pattern": "^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$"
            }
          }
        },
        {
          "type": "object",
          "title": "ReleaseMissedOutcome",
          "description": "The scheduler reached the release more than an hour after its time; nothing was published. A person may publish it now.",
          "additionalProperties": false,
          "required": [
            "kind",
            "at",
            "latenessSeconds"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "missed"
              ]
            },
            "at": {
              "$ref": "#/$defs/Timestamp"
            },
            "latenessSeconds": {
              "type": "integer",
              "minimum": 0
            }
          }
        },
        {
          "type": "object",
          "title": "ReleaseExpiredOutcome",
          "description": "No valid approval when the release was due: never approved, the approver can no longer publish it, the agent's `auto` window ended, or its creator left.",
          "additionalProperties": false,
          "required": [
            "kind",
            "at",
            "reason"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "expired"
              ]
            },
            "at": {
              "$ref": "#/$defs/Timestamp"
            },
            "reason": {
              "type": "string",
              "enum": [
                "unapproved",
                "approval_lost",
                "auto_window_ended",
                "creator_removed"
              ]
            }
          }
        },
        {
          "type": "object",
          "title": "ReleaseCanceledOutcome",
          "description": "Withdrawn by a person or an agent; its nodes are unlocked.",
          "additionalProperties": false,
          "required": [
            "kind",
            "at",
            "by"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "canceled"
              ]
            },
            "at": {
              "$ref": "#/$defs/Timestamp"
            },
            "by": {
              "$ref": "#/$defs/Actor"
            }
          }
        }
      ]
    },
    "ReleasePerson": {
      "type": "object",
      "description": "A staff person (`user_…`). Agents never appear here.",
      "additionalProperties": false,
      "required": [
        "id"
      ],
      "properties": {
        "id": {
          "type": "string",
          "pattern": "^user_[A-Za-z0-9]{6,32}$"
        },
        "name": {
          "type": "string",
          "maxLength": 200
        }
      }
    },
    "ReleaseState": {
      "type": "string",
      "description": "Lifecycle. `draft`: proposed or being assembled, nothing locked. `awaiting_approval`: waiting for a person; its nodes are locked. `scheduled`: approved (or allowed by `auto` mode) and locked until it runs. `running`: claimed by the scheduler. `published`: applied; `outcome` names the snapshot. `conflict`: a pinned node or its live base changed; held, nothing published. `missed`: the scheduler reached it more than an hour late; nothing published. `expired`: no valid approval at its time. `failed`: refused at run time (e.g. a dependency is missing). `canceled`: withdrawn.",
      "enum": [
        "draft",
        "awaiting_approval",
        "scheduled",
        "running",
        "published",
        "conflict",
        "missed",
        "expired",
        "failed",
        "canceled"
      ]
    },
    "ReleaseWhen": {
      "description": "When the release runs, discriminated by `kind`. Absent while a draft has no time yet.",
      "oneOf": [
        {
          "type": "object",
          "title": "ReleaseAt",
          "description": "At an instant. `at` is what the scheduler compares with the clock; when a person entered a wall-clock time, `localTime` keeps it and `at` is recomputed from it and `timeZone` before the release runs, never earlier than the wall-clock time.",
          "additionalProperties": false,
          "required": [
            "kind",
            "at",
            "timeZone"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "at"
              ]
            },
            "at": {
              "$ref": "#/$defs/Timestamp"
            },
            "timeZone": {
              "$ref": "#/$defs/TimeZone"
            },
            "localTime": {
              "$ref": "#/$defs/LocalDateTime"
            }
          }
        },
        {
          "type": "object",
          "title": "ReleaseOnApproval",
          "description": "As soon as it is approved (a gate-only change such as setting an expiry on live content, or \"publish when approved\").",
          "additionalProperties": false,
          "required": [
            "kind"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "on-approval"
              ]
            }
          }
        }
      ]
    },
    "Revision": {
      "type": "integer",
      "description": "Monotonic per-node revision used for optimistic locking (compare-and-swap on write).",
      "minimum": 0
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    },
    "TimeZone": {
      "type": "string",
      "description": "IANA time zone name from the tz database (RFC-0008), e.g. Europe/Istanbul, America/Argentina/Buenos_Aires, Etc/GMT+3 or UTC. Wall-clock times a person enters are kept with their zone, so the instant is recomputed when governments change the rules. The pattern bounds the shape only; writers also check the name against the runtime's Intl zone list.",
      "pattern": "^(?:UTC|[A-Z][A-Za-z_-]+(?:/[A-Za-z0-9_+-]+){1,2})$",
      "maxLength": 64
    }
  }
} as const;

export const AutomationSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/automation.schema.json",
  "title": "Automation",
  "description": "A recurring job on a site (RFC-0008), created by a person in Studio: either a built-in deterministic job that Cloudhal runs itself (reports, findings and notifications; it never publishes), or a scheduled agent task that an external agent picks up over MCP with the automation's own key, inside a run window, under a mode cap and budgets. No language model runs inside Cloudhal. Scheduling never grants rights: every call of a task runs with the key's scopes narrowed to its owner's current role. Automations live in D1 next to the graph; they are not graph nodes and are not part of site bundles.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "id",
    "siteId",
    "name",
    "job",
    "recurrence",
    "state",
    "consecutiveFailures",
    "owner",
    "createdAt",
    "updatedAt",
    "rev"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "id": {
      "$ref": "#/$defs/AutomationId"
    },
    "siteId": {
      "$ref": "#/$defs/Id"
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 120,
      "pattern": "^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]+$"
    },
    "job": {
      "$ref": "#/$defs/AutomationJob"
    },
    "recurrence": {
      "$ref": "#/$defs/AutomationRecurrence"
    },
    "state": {
      "$ref": "#/$defs/AutomationState"
    },
    "pausedReason": {
      "type": "string",
      "description": "Why the automation is not `active`: a person paused it; its agent paused it; three consecutive failures; a run exceeded its budget; the site's kill switch; its key was revoked; its owner left or no longer holds the scopes it needs.",
      "enum": [
        "person",
        "agent",
        "failures",
        "budget",
        "kill-switch",
        "key-revoked",
        "owner-removed",
        "role-changed"
      ]
    },
    "consecutiveFailures": {
      "type": "integer",
      "minimum": 0
    },
    "owner": {
      "$ref": "#/$defs/AutomationOwner"
    },
    "nextRunAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "updatedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "rev": {
      "$ref": "#/$defs/Revision"
    },
    "metadata": {
      "$ref": "#/$defs/Metadata"
    }
  },
  "$defs": {
    "AutomationBudget": {
      "type": "object",
      "description": "Per-run limits Cloudhal counts and enforces for an agent task: tool calls, mutations, approval requests filed and minutes since the run began. Exceeding one ends the run (`budget-exceeded`) and pauses the automation.",
      "additionalProperties": false,
      "required": [
        "maxToolCalls",
        "maxWrites",
        "maxApprovalRequests",
        "maxMinutes"
      ],
      "properties": {
        "maxToolCalls": {
          "type": "integer",
          "minimum": 1,
          "maximum": 500
        },
        "maxWrites": {
          "type": "integer",
          "minimum": 0,
          "maximum": 200
        },
        "maxApprovalRequests": {
          "type": "integer",
          "minimum": 0,
          "maximum": 20
        },
        "maxMinutes": {
          "type": "integer",
          "minimum": 1,
          "maximum": 240
        }
      }
    },
    "AutomationId": {
      "type": "string",
      "description": "An automation id: `aut_` and 6 to 32 letters or digits.",
      "pattern": "^aut_[A-Za-z0-9]{6,32}$"
    },
    "AutomationJob": {
      "description": "What runs, discriminated by `kind`.",
      "oneOf": [
        {
          "type": "object",
          "title": "BuiltinAutomationJob",
          "description": "A deterministic job Cloudhal runs itself, in bounded steps. Its outputs are findings, reports and Studio notifications; it never changes or publishes content.",
          "additionalProperties": false,
          "required": [
            "kind",
            "builtin"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "builtin"
              ]
            },
            "builtin": {
              "type": "string",
              "enum": [
                "broken-links",
                "stale-content",
                "feed-check",
                "weekly-digest",
                "cleanup"
              ]
            },
            "staleAfterDays": {
              "type": "integer",
              "description": "`stale-content` only: entries not updated for this many days are listed for review.",
              "minimum": 30,
              "maximum": 1095
            }
          }
        },
        {
          "type": "object",
          "title": "AgentTaskAutomationJob",
          "description": "A task an external agent performs over MCP. At each occurrence a run window opens for `windowMinutes`; the automation's key (`keyId`, owned by the automation's owner) is valid only inside an open run, which the agent starts with `begin_run` and ends with `end_run`. The run's mode is the key's effective mode capped by `modeCap`; it never waits for a person: calls that need one leave an approval request and the run ends. `readsUntrustedText` declares that the task reads visitor-supplied text (comments, 404 paths, fetched pages); such an automation's key cannot hold write scopes, and any run that reads such text is limited to reading, labelling and hiding from then on.",
          "additionalProperties": false,
          "required": [
            "kind",
            "keyId",
            "instructions",
            "modeCap",
            "readsUntrustedText",
            "windowMinutes",
            "budget"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "agent-task"
              ]
            },
            "keyId": {
              "type": "string",
              "pattern": "^[A-Za-z0-9_-]{6,64}$"
            },
            "instructions": {
              "type": "string",
              "description": "What the owner asks the agent to do, shown to the agent by `begin_run`. Plain text.",
              "minLength": 1,
              "maxLength": 2000,
              "pattern": "^[^\\x00-\\x08\\x0B-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]+$"
            },
            "skill": {
              "type": "string",
              "description": "A skill the run declares (its scopes and approval list narrow the run further).",
              "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
              "maxLength": 64
            },
            "modeCap": {
              "type": "string",
              "description": "The most autonomous mode a run may use; never `bypass`.",
              "enum": [
                "plan",
                "manual",
                "edits",
                "auto"
              ]
            },
            "readsUntrustedText": {
              "type": "boolean"
            },
            "windowMinutes": {
              "type": "integer",
              "minimum": 5,
              "maximum": 240
            },
            "budget": {
              "$ref": "#/$defs/AutomationBudget"
            }
          }
        }
      ]
    },
    "AutomationOwner": {
      "type": "object",
      "description": "The person who created the automation and owns its key (`user_…`). Agents never own automations.",
      "additionalProperties": false,
      "required": [
        "id"
      ],
      "properties": {
        "id": {
          "type": "string",
          "pattern": "^user_[A-Za-z0-9]{6,32}$"
        },
        "name": {
          "type": "string",
          "maxLength": 200
        }
      }
    },
    "AutomationRecurrence": {
      "type": "object",
      "description": "When the automation runs: the first occurrence as a wall-clock time in `timeZone`, repeated by `rule` (absent: once). Occurrences are computed in the zone, so \"Mondays 09:07\" stays 09:07 across daylight-saving changes; a time that does not exist on a given day (a spring-forward gap) runs at the next valid minute, and a time that occurs twice runs once, at the first (a documented deviation from RFC 5545 §3.3.10, which drops such occurrences). `preset` records which Studio choice produced the rule.",
      "additionalProperties": false,
      "required": [
        "start",
        "timeZone",
        "preset"
      ],
      "properties": {
        "start": {
          "$ref": "#/$defs/LocalDateTime"
        },
        "timeZone": {
          "$ref": "#/$defs/TimeZone"
        },
        "rule": {
          "$ref": "#/$defs/AutomationRule"
        },
        "preset": {
          "type": "string",
          "enum": [
            "once",
            "hourly",
            "daily",
            "weekdays",
            "weekly",
            "monthly",
            "custom"
          ]
        }
      }
    },
    "AutomationRule": {
      "type": "string",
      "description": "The recurrence as an RFC 5545 RRULE value in Cloudhal's subset, without the `RRULE:` prefix: FREQ DAILY, WEEKLY or MONTHLY; INTERVAL; BYDAY (ordinals such as 2TU or -1FR only with MONTHLY); BYMONTHDAY (1–31 or -1); BYHOUR; BYMINUTE; COUNT or UNTIL. The pattern bounds the vocabulary; the parser refuses repeated parts, COUNT with UNTIL, ordinals outside MONTHLY and runs closer than the job's minimum interval.",
      "maxLength": 300,
      "pattern": "^FREQ=(?:DAILY|WEEKLY|MONTHLY)(?:;(?:INTERVAL=[1-9][0-9]{0,2}|BYDAY=(?:[+-]?[1-5])?(?:MO|TU|WE|TH|FR|SA|SU)(?:,(?:[+-]?[1-5])?(?:MO|TU|WE|TH|FR|SA|SU)){0,6}|BYMONTHDAY=(?:-1|[1-9]|[12][0-9]|3[01])(?:,(?:-1|[1-9]|[12][0-9]|3[01])){0,30}|BYHOUR=(?:[01]?[0-9]|2[0-3])(?:,(?:[01]?[0-9]|2[0-3])){0,23}|BYMINUTE=[0-5]?[0-9](?:,[0-5]?[0-9]){0,3}|COUNT=[1-9][0-9]{0,3}|UNTIL=[0-9]{8}T[0-9]{6}Z))*$"
    },
    "AutomationState": {
      "type": "string",
      "description": "`active` runs on its recurrence; `paused` and `auto-paused` (by failures or a budget) wait for a person to resume; `broken` needs a person to repair it (key revoked, owner gone); `ended` reached its COUNT or UNTIL.",
      "enum": [
        "active",
        "paused",
        "auto-paused",
        "broken",
        "ended"
      ]
    },
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "LocalDateTime": {
      "type": "string",
      "description": "A wall-clock date and time without an offset, to the minute (YYYY-MM-DDTHH:mm), as a person entered it; always paired with a TimeZone (RFC-0008).",
      "pattern": "^[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])T(?:[01][0-9]|2[0-3]):[0-5][0-9]$"
    },
    "Metadata": {
      "type": "object",
      "description": "Free-form string-to-string map for extensions. Keys should be namespaced (e.g. cloudhal.source).",
      "additionalProperties": {
        "type": "string"
      }
    },
    "Revision": {
      "type": "integer",
      "description": "Monotonic per-node revision used for optimistic locking (compare-and-swap on write).",
      "minimum": 0
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    },
    "TimeZone": {
      "type": "string",
      "description": "IANA time zone name from the tz database (RFC-0008), e.g. Europe/Istanbul, America/Argentina/Buenos_Aires, Etc/GMT+3 or UTC. Wall-clock times a person enters are kept with their zone, so the instant is recomputed when governments change the rules. The pattern bounds the shape only; writers also check the name against the runtime's Intl zone list.",
      "pattern": "^(?:UTC|[A-Z][A-Za-z_-]+(?:/[A-Za-z0-9_+-]+){1,2})$",
      "maxLength": 64
    }
  }
} as const;

export const ScheduleRunSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/schedule-run.schema.json",
  "title": "ScheduleRun",
  "description": "One occurrence of something scheduled (RFC-0008): a release's execution or an automation's run. Its id is derived from the subject and `occurrenceAt`, so a second scheduler tick that reaches the same occurrence finds the same row and the effect happens at most once. `state` says whether the run itself completed; `outcome` says whether it did any work, because a run that ended cleanly may still have done nothing. Runs live in D1 and are kept 90 days; the audit log keeps what each call did.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "id",
    "siteId",
    "subject",
    "occurrenceAt",
    "state",
    "attempt",
    "createdAt",
    "updatedAt",
    "rev"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "id": {
      "$ref": "#/$defs/ScheduleRunId"
    },
    "siteId": {
      "$ref": "#/$defs/Id"
    },
    "subject": {
      "$ref": "#/$defs/ScheduleRunSubject"
    },
    "occurrenceAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "state": {
      "$ref": "#/$defs/ScheduleRunState"
    },
    "outcome": {
      "type": "string",
      "description": "What the run achieved, separately from whether it completed: `did-work` changed something or produced findings; `nothing-to-do`; `proposed` left drafts or proposals for people; `waiting-approval` filed requests a person must decide.",
      "enum": [
        "did-work",
        "nothing-to-do",
        "proposed",
        "waiting-approval"
      ]
    },
    "trigger": {
      "type": "string",
      "description": "What woke the scheduler: the every-minute cron trigger, the Durable Object clock's alarm, an admin request (backstop), the Node timer, or a person (\"Run now\", \"Publish now\").",
      "enum": [
        "cron",
        "alarm",
        "request",
        "node",
        "manual"
      ]
    },
    "attempt": {
      "type": "integer",
      "minimum": 1
    },
    "startedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "endedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "latenessSeconds": {
      "type": "integer",
      "minimum": 0
    },
    "adjusted": {
      "type": "string",
      "description": "The occurrence was moved: `dst-gap` (the wall-clock time did not exist that day, so it ran at the next valid minute) or `tzdata` (the zone's rules changed after it was planned).",
      "enum": [
        "dst-gap",
        "tzdata"
      ]
    },
    "window": {
      "$ref": "#/$defs/ScheduleRunWindow"
    },
    "usage": {
      "$ref": "#/$defs/ScheduleRunUsage"
    },
    "taint": {
      "$ref": "#/$defs/ScheduleRunTaint"
    },
    "summary": {
      "type": "string",
      "description": "The agent's own account of the run (`end_run`) or the built-in job's report line. Plain text written by an agent: Studio renders it as text and never as an instruction.",
      "maxLength": 2000,
      "pattern": "^[^\\x00-\\x08\\x0B-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$"
    },
    "counts": {
      "type": "object",
      "description": "Findings by name (e.g. `broken-links`, `stale-entries`, `proposals`).",
      "propertyNames": {
        "type": "string",
        "pattern": "^[a-z][a-z0-9-]{0,40}$"
      },
      "maxProperties": 20,
      "additionalProperties": {
        "type": "integer",
        "minimum": 0
      }
    },
    "approvalIds": {
      "type": "array",
      "description": "Approval requests the run filed.",
      "items": {
        "$ref": "#/$defs/Id"
      },
      "uniqueItems": true,
      "maxItems": 50
    },
    "error": {
      "$ref": "#/$defs/ScheduleRunError"
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "updatedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "rev": {
      "$ref": "#/$defs/Revision"
    }
  },
  "$defs": {
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "Revision": {
      "type": "integer",
      "description": "Monotonic per-node revision used for optimistic locking (compare-and-swap on write).",
      "minimum": 0
    },
    "ScheduleRunError": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "code"
      ],
      "properties": {
        "code": {
          "type": "string",
          "pattern": "^[a-z][a-z0-9_]{0,63}$"
        },
        "message": {
          "type": "string",
          "maxLength": 500,
          "pattern": "^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$"
        }
      }
    },
    "ScheduleRunId": {
      "type": "string",
      "description": "A run id: `run_` and 6 to 32 letters or digits, derived from the subject id and `occurrenceAt` (the occurrence's idempotency key).",
      "pattern": "^run_[A-Za-z0-9]{6,32}$"
    },
    "ScheduleRunState": {
      "type": "string",
      "description": "`due`: claimed occurrence not started yet; `ready`: an agent task's window is open and waits for `begin_run`; `running`; `succeeded`; `failed`; `missed`: the window closed or the scheduler came too late; `skipped`: a missed occurrence coalesced into a later one; `budget-exceeded`; `killed`: stopped by a pause or a kill switch.",
      "enum": [
        "due",
        "ready",
        "running",
        "succeeded",
        "failed",
        "missed",
        "skipped",
        "budget-exceeded",
        "killed"
      ]
    },
    "ScheduleRunSubject": {
      "description": "What ran, discriminated by `kind`.",
      "oneOf": [
        {
          "type": "object",
          "title": "ReleaseRunSubject",
          "additionalProperties": false,
          "required": [
            "kind",
            "releaseId"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "release"
              ]
            },
            "releaseId": {
              "type": "string",
              "pattern": "^rel_[A-Za-z0-9]{6,32}$"
            }
          }
        },
        {
          "type": "object",
          "title": "AutomationRunSubject",
          "additionalProperties": false,
          "required": [
            "kind",
            "automationId",
            "job"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "automation"
              ]
            },
            "automationId": {
              "type": "string",
              "pattern": "^aut_[A-Za-z0-9]{6,32}$"
            },
            "job": {
              "type": "string",
              "enum": [
                "builtin",
                "agent-task"
              ]
            }
          }
        },
        {
          "type": "object",
          "title": "SessionRunSubject",
          "description": "RFC-0058 §6b.1 (RFC-0008 §11.2 amended): a session run an agent opened with `open_run`, so its calls group in presence and the audit log. A client's sub-agent opens its own, nested under its orchestrator's with `parentRunId`. Not scheduled: it has no occurrence of its own beyond when it was opened.",
          "additionalProperties": false,
          "required": [
            "kind"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "session"
              ]
            },
            "parentRunId": {
              "$ref": "#/$defs/ScheduleRunId"
            },
            "label": {
              "type": "string",
              "description": "What the agent says the session is for. Plain text written by an agent: shown as text, never as an instruction.",
              "maxLength": 200,
              "pattern": "^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$"
            }
          }
        }
      ]
    },
    "ScheduleRunTaint": {
      "type": "object",
      "description": "The run read visitor-supplied text at `at` through `tool`; from then on it may only read, label, hide and pause.",
      "additionalProperties": false,
      "required": [
        "at",
        "tool"
      ],
      "properties": {
        "at": {
          "$ref": "#/$defs/Timestamp"
        },
        "tool": {
          "type": "string",
          "pattern": "^[a-z][a-z0-9_]{0,63}$"
        }
      }
    },
    "ScheduleRunUsage": {
      "type": "object",
      "description": "What the run used against its budget, counted by the server.",
      "additionalProperties": false,
      "required": [
        "toolCalls",
        "writes",
        "approvalRequests"
      ],
      "properties": {
        "toolCalls": {
          "type": "integer",
          "minimum": 0
        },
        "writes": {
          "type": "integer",
          "minimum": 0
        },
        "approvalRequests": {
          "type": "integer",
          "minimum": 0
        }
      }
    },
    "ScheduleRunWindow": {
      "type": "object",
      "description": "An agent task's run window: the automation's key is valid only between `opensAt` and `closesAt`, and only inside a run it began.",
      "additionalProperties": false,
      "required": [
        "opensAt",
        "closesAt"
      ],
      "properties": {
        "opensAt": {
          "$ref": "#/$defs/Timestamp"
        },
        "closesAt": {
          "$ref": "#/$defs/Timestamp"
        }
      }
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const GlossarySchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/glossary.schema.json",
  "title": "Glossary",
  "description": "A site's translation glossary (RFC-0033 §2): terms with their approved translation per locale, and terms never to translate (brand and product names). Agents translating content read it as hard constraints; the checks flag drafts that break it. One per site, snapshotted like every node.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "id",
    "siteId",
    "entries",
    "rev",
    "createdAt",
    "updatedAt"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "id": {
      "$ref": "#/$defs/Id"
    },
    "siteId": {
      "$ref": "#/$defs/Id"
    },
    "entries": {
      "type": "array",
      "description": "Unique by term (case-insensitive); order is the editor's.",
      "items": {
        "$ref": "#/$defs/GlossaryEntry"
      },
      "maxItems": 2000
    },
    "rev": {
      "$ref": "#/$defs/Revision"
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "updatedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "metadata": {
      "$ref": "#/$defs/Metadata"
    }
  },
  "$defs": {
    "GlossaryEntry": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "term"
      ],
      "properties": {
        "term": {
          "type": "string",
          "description": "The term as written in the site's default locale.",
          "minLength": 1,
          "maxLength": 200
        },
        "note": {
          "type": "string",
          "description": "Context for translators and agents: meaning, part of speech, where it appears.",
          "maxLength": 500
        },
        "doNotTranslate": {
          "type": "boolean",
          "description": "Keep the term as written in every locale (brand, product or proper names). Such an entry has no translations."
        },
        "caseSensitive": {
          "type": "boolean",
          "description": "Match the term only with this exact capitalisation."
        },
        "translations": {
          "type": "object",
          "description": "The approved translation per locale (never the default locale).",
          "propertyNames": {
            "$ref": "#/$defs/Locale"
          },
          "additionalProperties": {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "text"
            ],
            "properties": {
              "text": {
                "type": "string",
                "minLength": 1,
                "maxLength": 200
              },
              "note": {
                "type": "string",
                "maxLength": 500
              }
            }
          }
        }
      }
    },
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "Locale": {
      "type": "string",
      "description": "BCP 47 language tag, e.g. en, tr, en-US.",
      "pattern": "^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$"
    },
    "Metadata": {
      "type": "object",
      "description": "Free-form string-to-string map for extensions. Keys should be namespaced (e.g. cloudhal.source).",
      "additionalProperties": {
        "type": "string"
      }
    },
    "Revision": {
      "type": "integer",
      "description": "Monotonic per-node revision used for optimistic locking (compare-and-swap on write).",
      "minimum": 0
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const ReleaseManifestSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/release-manifest.schema.json",
  "title": "ReleaseManifest",
  "description": "cloudhal.release-manifest@1 (RFC-0046): the manifest of one Cloudhal release bundle, published as the release asset manifest.json next to the gzip tarball cloudhal-release-<version>.tar.gz. A project release is signed through release-statement.json, which pins this file's SHA-256 and size (signing.signature = release-statement.sig); the legacy form manifest.sig, a raw 64-byte Ed25519 signature over these exact bytes, is for development keys only. It describes every built Worker module and static asset by size and SHA-256, the binding templates, feature levels, migration range and rollback facts a remote deployer needs to install, update or refuse a version without running a build. Portable on purpose: it references common only for SchemaVersion and Timestamp; every other definition is local.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "format",
    "version",
    "channel",
    "securityRelease",
    "commit",
    "createdAt",
    "contracts",
    "levels",
    "migrations",
    "durableObjects",
    "runtime",
    "toolchain",
    "theme",
    "skills",
    "workers",
    "bindingTemplates",
    "requiredScopes",
    "optionalScopes",
    "requiredCapabilities",
    "optionalCapabilities",
    "starter",
    "features",
    "planVersion",
    "signing"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "format": {
      "type": "string",
      "enum": [
        "cloudhal.release-manifest@1"
      ]
    },
    "version": {
      "$ref": "#/$defs/CloudhalVersion"
    },
    "channel": {
      "type": "string",
      "enum": [
        "stable",
        "next"
      ]
    },
    "securityRelease": {
      "type": "boolean"
    },
    "commit": {
      "type": "string",
      "pattern": "^[0-9a-f]{40}$"
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "contracts": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "schemaVersion"
      ],
      "properties": {
        "schemaVersion": {
          "type": "integer",
          "enum": [
            1
          ]
        }
      }
    },
    "levels": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "schedules",
        "gates"
      ],
      "properties": {
        "schedules": {
          "type": "integer",
          "minimum": 0
        },
        "gates": {
          "type": "integer",
          "minimum": 0
        }
      }
    },
    "migrations": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "first",
        "last",
        "count",
        "names",
        "compatibleWithPrevious"
      ],
      "properties": {
        "first": {
          "$ref": "#/$defs/MigrationName"
        },
        "last": {
          "$ref": "#/$defs/MigrationName"
        },
        "count": {
          "type": "integer",
          "minimum": 1
        },
        "names": {
          "type": "array",
          "minItems": 1,
          "uniqueItems": true,
          "items": {
            "$ref": "#/$defs/MigrationName"
          }
        },
        "compatibleWithPrevious": {
          "type": "boolean"
        }
      }
    },
    "durableObjects": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "bindings",
        "lifecycleChange"
      ],
      "properties": {
        "bindings": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "name",
              "className",
              "migration"
            ],
            "properties": {
              "name": {
                "$ref": "#/$defs/BindingName"
              },
              "className": {
                "type": "string",
                "pattern": "^[A-Z][A-Za-z0-9]*$"
              },
              "migration": {
                "type": "string",
                "pattern": "^v[1-9][0-9]*$"
              }
            }
          }
        },
        "lifecycleChange": {
          "type": "boolean"
        }
      }
    },
    "runtime": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "compatibilityDate",
        "compatibilityFlags"
      ],
      "properties": {
        "compatibilityDate": {
          "type": "string",
          "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$"
        },
        "compatibilityFlags": {
          "type": "array",
          "uniqueItems": true,
          "items": {
            "type": "string",
            "pattern": "^[a-z0-9_]+$"
          }
        }
      }
    },
    "toolchain": {
      "type": "object",
      "additionalProperties": {
        "type": "string",
        "maxLength": 64
      }
    },
    "theme": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "name",
        "version",
        "blockTypes",
        "settingsSha256",
        "designSha256"
      ],
      "properties": {
        "name": {
          "type": "string",
          "pattern": "^[a-z][a-z0-9-]{0,63}$"
        },
        "version": {
          "type": "string",
          "maxLength": 64
        },
        "blockTypes": {
          "type": "array",
          "uniqueItems": true,
          "items": {
            "type": "string"
          }
        },
        "settingsSha256": {
          "$ref": "#/$defs/Sha256Hex"
        },
        "designSha256": {
          "$ref": "#/$defs/Sha256Hex"
        }
      }
    },
    "skills": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "name",
          "sha256"
        ],
        "properties": {
          "name": {
            "type": "string",
            "pattern": "^[a-z][a-z0-9-]{0,63}$"
          },
          "sha256": {
            "$ref": "#/$defs/Sha256Hex"
          }
        }
      }
    },
    "workers": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "site",
        "admin"
      ],
      "properties": {
        "site": {
          "$ref": "#/$defs/WorkerArtifact"
        },
        "admin": {
          "$ref": "#/$defs/WorkerArtifact"
        }
      }
    },
    "bindingTemplates": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "site",
        "admin"
      ],
      "properties": {
        "site": {
          "$ref": "#/$defs/BindingTemplate"
        },
        "admin": {
          "$ref": "#/$defs/BindingTemplate"
        }
      }
    },
    "requiredScopes": {
      "type": "array",
      "uniqueItems": true,
      "items": {
        "$ref": "#/$defs/ScopeId"
      }
    },
    "optionalScopes": {
      "type": "array",
      "uniqueItems": true,
      "items": {
        "$ref": "#/$defs/ScopeId"
      }
    },
    "requiredCapabilities": {
      "type": "array",
      "uniqueItems": true,
      "items": {
        "$ref": "#/$defs/Capability"
      }
    },
    "optionalCapabilities": {
      "type": "array",
      "uniqueItems": true,
      "items": {
        "$ref": "#/$defs/Capability"
      }
    },
    "starter": {
      "oneOf": [
        {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "kind"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "admin-api"
              ]
            }
          }
        },
        {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "kind",
            "path",
            "bytes",
            "sha256",
            "siteId"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "bundle"
              ]
            },
            "path": {
              "type": "string",
              "pattern": "^starter/[A-Za-z0-9._-]+$"
            },
            "bytes": {
              "type": "integer",
              "minimum": 1
            },
            "sha256": {
              "$ref": "#/$defs/Sha256Hex"
            },
            "siteId": {
              "$ref": "#/$defs/SiteId"
            }
          }
        }
      ]
    },
    "features": {
      "type": "object",
      "additionalProperties": {
        "type": "boolean"
      },
      "required": [
        "adminSitesAcceptsSiteId",
        "healthReportsVersion",
        "mediaTransformVar"
      ],
      "properties": {
        "adminSitesAcceptsSiteId": {
          "type": "boolean"
        },
        "healthReportsVersion": {
          "type": "boolean"
        },
        "mediaTransformVar": {
          "type": "boolean"
        }
      }
    },
    "planVersion": {
      "type": "integer",
      "minimum": 1
    },
    "signing": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "keyId",
        "algorithm",
        "signature"
      ],
      "properties": {
        "keyId": {
          "type": "string",
          "pattern": "^[a-z0-9][a-z0-9-]{2,63}$"
        },
        "algorithm": {
          "type": "string",
          "enum": [
            "Ed25519"
          ]
        },
        "signature": {
          "type": "string",
          "enum": [
            "manifest.sig",
            "release-statement.sig"
          ]
        }
      }
    }
  },
  "$defs": {
    "BindingName": {
      "type": "string",
      "pattern": "^[A-Z][A-Z0-9_]*(_\\*)?$"
    },
    "BindingTemplate": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "bindings",
        "vars",
        "secrets"
      ],
      "properties": {
        "bindings": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "name",
              "type",
              "required"
            ],
            "properties": {
              "name": {
                "$ref": "#/$defs/BindingName"
              },
              "type": {
                "type": "string",
                "enum": [
                  "d1",
                  "r2_bucket",
                  "assets",
                  "service",
                  "durable_object_namespace",
                  "analytics_engine",
                  "analytics_sql",
                  "ratelimit",
                  "ai_search",
                  "send_email",
                  "ai",
                  "browser"
                ]
              },
              "required": {
                "type": "boolean"
              },
              "aliases": {
                "type": "array",
                "items": {
                  "$ref": "#/$defs/BindingName"
                }
              }
            }
          }
        },
        "vars": {
          "type": "array",
          "uniqueItems": true,
          "items": {
            "$ref": "#/$defs/BindingName"
          }
        },
        "secrets": {
          "type": "array",
          "uniqueItems": true,
          "items": {
            "$ref": "#/$defs/SecretName"
          }
        },
        "cache": {
          "type": "boolean"
        },
        "cron": {
          "type": "string",
          "pattern": "^[0-9*/,\\- ]+$"
        }
      }
    },
    "Capability": {
      "type": "string",
      "enum": [
        "account",
        "workers",
        "d1",
        "r2",
        "analytics",
        "domains"
      ]
    },
    "CloudhalVersion": {
      "type": "string",
      "pattern": "^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$"
    },
    "MigrationName": {
      "type": "string",
      "pattern": "^[0-9]{4}_[a-z0-9_]+$"
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "ScopeId": {
      "type": "string",
      "pattern": "^[a-z0-9-]+(\\.[a-z0-9-]+)+$"
    },
    "SecretName": {
      "type": "string",
      "enum": [
        "BETTER_AUTH_SECRET",
        "MCP_STATE_KEY",
        "CLOUDHAL_PREVIEW_SECRET",
        "CLOUDHAL_PURGE_TOKEN",
        "CLOUDHAL_DEPLOY_TOKEN",
        "CLOUDHAL_SETUP_TOKEN",
        "CLOUDHAL_COMMENTS_KEY",
        "CLOUDHAL_UPLOAD_SECRET",
        "CLOUDHAL_FORMS_KEY"
      ]
    },
    "Sha256Hex": {
      "type": "string",
      "pattern": "^[0-9a-f]{64}$"
    },
    "SiteId": {
      "type": "string",
      "pattern": "^site_[A-Za-z0-9]{6,32}$"
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    },
    "WorkerArtifact": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "mainModule",
        "modules",
        "assets"
      ],
      "properties": {
        "mainModule": {
          "type": "string",
          "pattern": "^[A-Za-z0-9._/-]+$"
        },
        "modules": {
          "type": "array",
          "minItems": 1,
          "items": {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "path",
              "type",
              "bytes",
              "sha256"
            ],
            "properties": {
              "path": {
                "type": "string",
                "pattern": "^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$"
              },
              "type": {
                "type": "string",
                "enum": [
                  "esm",
                  "cjs",
                  "wasm",
                  "text",
                  "data"
                ]
              },
              "bytes": {
                "type": "integer",
                "minimum": 1
              },
              "sha256": {
                "$ref": "#/$defs/Sha256Hex"
              }
            }
          }
        },
        "assets": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "count",
            "bytes",
            "files",
            "headers"
          ],
          "properties": {
            "count": {
              "type": "integer",
              "minimum": 0,
              "maximum": 20000
            },
            "bytes": {
              "type": "integer",
              "minimum": 0
            },
            "files": {
              "type": "array",
              "maxItems": 20000,
              "items": {
                "type": "object",
                "additionalProperties": false,
                "required": [
                  "path",
                  "bytes",
                  "sha256",
                  "assetHash",
                  "contentType"
                ],
                "properties": {
                  "path": {
                    "type": "string",
                    "pattern": "^/[^\\s]*$",
                    "maxLength": 1024
                  },
                  "bytes": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 26214400
                  },
                  "sha256": {
                    "$ref": "#/$defs/Sha256Hex"
                  },
                  "assetHash": {
                    "type": "string",
                    "pattern": "^[0-9a-f]{32}$"
                  },
                  "contentType": {
                    "type": "string",
                    "maxLength": 128
                  }
                }
              }
            },
            "headers": {
              "type": "string",
              "maxLength": 100000
            },
            "config": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "not_found_handling": {
                  "type": "string",
                  "enum": [
                    "none",
                    "404-page",
                    "single-page-application"
                  ]
                },
                "run_worker_first": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "pattern": "^/"
                  }
                }
              }
            }
          }
        },
        "bindingTemplate": {
          "type": "string",
          "enum": [
            "site",
            "admin"
          ]
        }
      }
    }
  }
} as const;

export const ReleaseStatementSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/release-statement.schema.json",
  "title": "ReleaseStatement",
  "description": "cloudhal.release-statement@1 (RFC-0046): the small canonical document a Cloudhal release signs, published as the release asset release-statement.json next to release-statement.sig (a raw 64-byte Ed25519 signature over the exact bytes, at most 4096 of them). It names the version, channel, commit and key id and pins the SHA-256 and size of manifest.json and of the tarball, so a remote deployer verifies one small file and then checks every other asset by digest. Canonical bytes: keys sorted recursively, 2-space indent, a trailing newline; a consumer verifies the bytes it downloaded and never re-serialises them. Portable on purpose: it references common only for SchemaVersion and Timestamp.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "format",
    "version",
    "channel",
    "securityRelease",
    "commit",
    "createdAt",
    "signing",
    "manifest",
    "tarball"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "format": {
      "type": "string",
      "enum": [
        "cloudhal.release-statement@1"
      ]
    },
    "version": {
      "$ref": "#/$defs/CloudhalVersion"
    },
    "channel": {
      "type": "string",
      "enum": [
        "stable",
        "next"
      ]
    },
    "securityRelease": {
      "type": "boolean"
    },
    "commit": {
      "type": "string",
      "pattern": "^[0-9a-f]{40}$"
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "signing": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "keyId",
        "algorithm",
        "signature"
      ],
      "properties": {
        "keyId": {
          "type": "string",
          "pattern": "^[a-z0-9][a-z0-9-]{2,63}$"
        },
        "algorithm": {
          "type": "string",
          "enum": [
            "Ed25519"
          ]
        },
        "signature": {
          "type": "string",
          "enum": [
            "release-statement.sig"
          ]
        }
      }
    },
    "manifest": {
      "$ref": "#/$defs/StatementAsset"
    },
    "tarball": {
      "$ref": "#/$defs/StatementAsset"
    }
  },
  "$defs": {
    "CloudhalVersion": {
      "type": "string",
      "pattern": "^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$"
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Sha256Hex": {
      "type": "string",
      "pattern": "^[0-9a-f]{64}$"
    },
    "StatementAsset": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "name",
        "sha256",
        "bytes"
      ],
      "properties": {
        "name": {
          "type": "string",
          "pattern": "^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$"
        },
        "sha256": {
          "$ref": "#/$defs/Sha256Hex"
        },
        "bytes": {
          "type": "integer",
          "minimum": 1,
          "maximum": 104857600
        }
      }
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const ReleaseKeysSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/release-keys.schema.json",
  "title": "ReleaseKeys",
  "description": "cloudhal.release-keys@1 (RFC-0046 §9): the root-signed list of Cloudhal's release and yank keys, published as keys.json at https://cloudhal.dev/.well-known/cloudhal/keys.json next to keys.json.sig (a raw 64-byte Ed25519 signature by the offline root over the exact bytes). A consumer uses it only to reduce trust in the keys it pins: revoke, mark retiring, narrow a validity window; it never adds a key. Canonical bytes as for the release statement.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "format",
    "issuedAt",
    "expires",
    "signing",
    "keys"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "format": {
      "type": "string",
      "enum": [
        "cloudhal.release-keys@1"
      ]
    },
    "issuedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "expires": {
      "description": "At most 13 months after issuedAt; a consumer refuses an expired list.",
      "$ref": "#/$defs/Timestamp"
    },
    "signing": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "keyId",
        "algorithm",
        "signature"
      ],
      "properties": {
        "keyId": {
          "description": "The root key that signed this list.",
          "$ref": "#/$defs/KeyId"
        },
        "algorithm": {
          "type": "string",
          "enum": [
            "Ed25519"
          ]
        },
        "signature": {
          "type": "string",
          "enum": [
            "keys.json.sig"
          ]
        }
      }
    },
    "keys": {
      "type": "array",
      "maxItems": 64,
      "items": {
        "$ref": "#/$defs/ListedKey"
      }
    }
  },
  "$defs": {
    "KeyId": {
      "type": "string",
      "pattern": "^[a-z0-9][a-z0-9-]{2,63}$"
    },
    "ListedKey": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "keyId",
        "publicKey",
        "role",
        "notBefore",
        "notAfter",
        "status"
      ],
      "properties": {
        "keyId": {
          "$ref": "#/$defs/KeyId"
        },
        "publicKey": {
          "description": "The raw 32-byte Ed25519 public key, base64.",
          "type": "string",
          "pattern": "^[A-Za-z0-9+/]{43}=$"
        },
        "role": {
          "type": "string",
          "enum": [
            "release",
            "yank"
          ]
        },
        "notBefore": {
          "$ref": "#/$defs/Timestamp"
        },
        "notAfter": {
          "$ref": "#/$defs/Timestamp"
        },
        "status": {
          "type": "string",
          "enum": [
            "active",
            "retiring",
            "revoked"
          ]
        }
      }
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const ReleaseYankListSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/release-yank-list.schema.json",
  "title": "ReleaseYankList",
  "description": "cloudhal.release-yank-list@1 (RFC-0046 §9): the yank list, published as yanked.json at https://cloudhal.dev/.well-known/cloudhal/yanked.json next to yanked.json.sig (a raw 64-byte Ed25519 signature by a yank-role key from keys.json over the exact bytes). It only reduces trust: versions no consumer may install, and release key ids every consumer must refuse. Re-signed weekly; it expires 30 days after issuedAt, and a stale list blocks new installs only.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "format",
    "serial",
    "issuedAt",
    "expires",
    "signing",
    "versions",
    "revokedKeys"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "format": {
      "type": "string",
      "enum": [
        "cloudhal.release-yank-list@1"
      ]
    },
    "serial": {
      "description": "Increases by one at every signing. A consumer that keeps state refuses a serial lower than the last one it saw (a rollback to an older, validly signed list).",
      "type": "integer",
      "minimum": 1,
      "maximum": 9007199254740991
    },
    "issuedAt": {
      "$ref": "#/$defs/Timestamp"
    },
    "expires": {
      "description": "Exactly 30 days after issuedAt.",
      "$ref": "#/$defs/Timestamp"
    },
    "signing": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "keyId",
        "algorithm",
        "signature"
      ],
      "properties": {
        "keyId": {
          "description": "The yank-role key that signed this list.",
          "$ref": "#/$defs/KeyId"
        },
        "algorithm": {
          "type": "string",
          "enum": [
            "Ed25519"
          ]
        },
        "signature": {
          "type": "string",
          "enum": [
            "yanked.json.sig"
          ]
        }
      }
    },
    "versions": {
      "type": "array",
      "maxItems": 1000,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "version",
          "yankedAt",
          "reason"
        ],
        "properties": {
          "version": {
            "$ref": "#/$defs/CloudhalVersion"
          },
          "yankedAt": {
            "$ref": "#/$defs/Timestamp"
          },
          "reason": {
            "type": "string",
            "minLength": 1,
            "maxLength": 500
          }
        }
      }
    },
    "revokedKeys": {
      "type": "array",
      "maxItems": 64,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "keyId",
          "revokedAt",
          "reason"
        ],
        "properties": {
          "keyId": {
            "$ref": "#/$defs/KeyId"
          },
          "revokedAt": {
            "$ref": "#/$defs/Timestamp"
          },
          "reason": {
            "type": "string",
            "minLength": 1,
            "maxLength": 500
          }
        }
      }
    }
  },
  "$defs": {
    "CloudhalVersion": {
      "type": "string",
      "pattern": "^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$"
    },
    "KeyId": {
      "type": "string",
      "pattern": "^[a-z0-9][a-z0-9-]{2,63}$"
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const OwnershipManifestSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/ownership-manifest.schema.json",
  "title": "OwnershipManifest",
  "description": "Which released starter a site project was copied from (RFC-0049). Zones come from the CLI's starter index for that release.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "starter"
  ],
  "properties": {
    "schemaVersion": {
      "type": "integer",
      "enum": [
        1
      ]
    },
    "starter": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "name",
        "version"
      ],
      "properties": {
        "name": {
          "type": "string",
          "pattern": "^[a-z][a-z0-9-]{0,63}$"
        },
        "version": {
          "description": "The @cloudhal/cli version that copied it. Same pattern as release-manifest's CloudhalVersion (a cross-file $ref there is not allowed).",
          "type": "string",
          "pattern": "^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$"
        },
        "source": {
          "description": "True when copied from a source checkout: the version may not be released.",
          "type": "boolean"
        }
      }
    }
  }
} as const;

export const CatalogManifestSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/catalog-manifest.schema.json",
  "title": "CatalogManifest",
  "description": "RFC-0051 §3: the catalog a site Worker renders, served by `GET /__cloudhal/catalog`: the catalog version, the primitives it draws and those its theme omits, and the theme's own block types as data. The admin checks each block with `checkBlockType` when it arrives and builds the binding's block registry from them. Not a graph node: no `rev`.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "catalogVersion",
    "hash"
  ],
  "properties": {
    "schemaVersion": {
      "type": "integer",
      "enum": [
        1
      ]
    },
    "catalogVersion": {
      "$ref": "#/$defs/CatalogVersion"
    },
    "hash": {
      "type": "string",
      "description": "Lower-case hex SHA-256 of the manifest's canonical JSON without `hash`; `/__cloudhal/features` reports it as `catalog.hash`.",
      "pattern": "^[0-9a-f]{64}$"
    },
    "theme": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "name"
      ],
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 100
        }
      }
    },
    "primitives": {
      "type": "array",
      "description": "The built-in primitives this renderer draws, by name (PascalCase).",
      "items": {
        "type": "string",
        "pattern": "^[A-Z][A-Za-z0-9]{0,63}$"
      }
    },
    "omit": {
      "type": "array",
      "description": "Primitives the theme does not render (RFC-0018 `catalog`).",
      "items": {
        "type": "string",
        "pattern": "^[A-Z][A-Za-z0-9]{0,63}$"
      }
    },
    "blocks": {
      "type": "array",
      "description": "The theme's block types (RFC-0015 §6), each as full `BlockType` data. Built-ins are not listed: every renderer of this catalog version has them.",
      "items": {
        "type": "object",
        "title": "CatalogManifestBlock",
        "additionalProperties": false,
        "required": [
          "name",
          "title",
          "where",
          "stability",
          "props"
        ],
        "properties": {
          "name": {
            "type": "string",
            "pattern": "^[a-z][a-z0-9-]{1,40}$"
          },
          "title": {
            "$ref": "#/$defs/CatalogText"
          },
          "description": {
            "$ref": "#/$defs/CatalogText"
          },
          "icon": {
            "type": "string",
            "minLength": 1,
            "maxLength": 100
          },
          "category": {
            "type": "string",
            "enum": [
              "text",
              "media",
              "layout",
              "data"
            ]
          },
          "where": {
            "type": "array",
            "minItems": 1,
            "items": {
              "type": "string",
              "enum": [
                "section",
                "body"
              ]
            }
          },
          "stability": {
            "type": "string",
            "enum": [
              "stable",
              "experimental",
              "deprecated"
            ]
          },
          "content": {
            "type": "string",
            "enum": [
              "markdown",
              "none"
            ]
          },
          "props": {
            "type": "object",
            "description": "The RFC-0015 props schema (a JSON Schema subset), checked by `checkBlockType`, not by this contract.",
            "additionalProperties": true
          },
          "example": {
            "type": "object",
            "description": "`{ props, markdown? }`, checked against `props` by `checkBlockType`.",
            "additionalProperties": true
          },
          "overlaysHeader": {
            "type": "string",
            "description": "RFC-0050 §7: the hero surface a section block paints under a transparent header.",
            "enum": [
              "inverse",
              "brand",
              "accent",
              "gradient"
            ]
          }
        }
      }
    }
  },
  "$defs": {
    "CatalogText": {
      "type": "object",
      "description": "A block's words, one per UI locale (`en` required, which `checkBlockType` checks). A block type's plain string arrives as `{ \"en\": … }`.",
      "additionalProperties": {
        "type": "string"
      }
    },
    "CatalogVersion": {
      "type": "string",
      "description": "RFC-0051 §1: a catalog version, `<major>.<minor>`, compared numerically (1.10 > 1.7). Content without one counts as 1.0.",
      "pattern": "^(0|[1-9][0-9]{0,2})\\.(0|[1-9][0-9]{0,3})$"
    }
  }
} as const;

export const FormSubmissionSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/form-submission.schema.json",
  "title": "FormSubmission",
  "description": "The document a form destination receives for one reader's answer to a published Form (RFC-0053, RFC-0057 §4). Cloudhal builds it from a checked post and delivers it; it is never stored: no table, snapshot, diff, bundle, search index or log holds it. The browser's post is not this contract: its field set comes from the published form, and labels are copied from the published page. There is no field for an IP address, its hash, a challenge or a key (additionalProperties: false). `id` is also the `Cloudhal-Delivery-Id` header, so a receiver can drop a repeat.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "id",
    "siteId",
    "form",
    "snapshotId",
    "purpose",
    "values",
    "proof",
    "createdAt"
  ],
  "properties": {
    "schemaVersion": {
      "$ref": "#/$defs/SchemaVersion"
    },
    "id": {
      "$ref": "#/$defs/FormSubmissionId"
    },
    "siteId": {
      "$ref": "#/$defs/Id"
    },
    "form": {
      "$ref": "#/$defs/FormRef"
    },
    "snapshotId": {
      "$ref": "#/$defs/Id",
      "description": "The published snapshot the post was checked against."
    },
    "purpose": {
      "type": "string",
      "description": "The Form's purpose when the post arrived. `newsletter` is stage C's (RFC-0053 §7).",
      "enum": [
        "contact",
        "feedback",
        "quote",
        "rsvp",
        "newsletter"
      ]
    },
    "locale": {
      "$ref": "#/$defs/Locale"
    },
    "labels": {
      "type": "array",
      "description": "What the checks noticed about the post: links in the text, a post without the form module (no-script), and (RFC-0056 §3) a post a browser agent sent for the reader (agent). Labels never stop a delivery; a receiver may use them to sort.",
      "maxItems": 3,
      "uniqueItems": true,
      "items": {
        "type": "string",
        "enum": [
          "links",
          "no-script",
          "agent"
        ]
      }
    },
    "values": {
      "type": "array",
      "description": "The answers, in the published form's field order, with labels copied from the published page at submission time (never from the browser).",
      "maxItems": 30,
      "items": {
        "$ref": "#/$defs/FormValue"
      }
    },
    "consent": {
      "$ref": "#/$defs/FormConsent"
    },
    "page": {
      "type": "object",
      "description": "The published page the Form was on.",
      "additionalProperties": false,
      "required": [
        "path"
      ],
      "properties": {
        "path": {
          "$ref": "#/$defs/Path"
        },
        "title": {
          "type": "string",
          "maxLength": 200
        }
      }
    },
    "proof": {
      "type": "string",
      "description": "How the post proved it came from a person: the proof-of-work challenge, Turnstile, or neither (a post without script, accepted only when the site allows it, and labelled `no-script`).",
      "enum": [
        "pow",
        "turnstile",
        "no-script"
      ]
    },
    "createdAt": {
      "$ref": "#/$defs/Timestamp"
    }
  },
  "$defs": {
    "FieldName": {
      "type": "string",
      "description": "A field's `name` on the published Form.",
      "pattern": "^[a-z][a-z0-9_]{0,31}$"
    },
    "FormConsent": {
      "type": "object",
      "description": "The notice the page showed (`FormNotice.version`) and whether the reader ticked the platform's consent box.",
      "additionalProperties": false,
      "required": [
        "version",
        "given"
      ],
      "properties": {
        "version": {
          "type": "integer",
          "minimum": 1
        },
        "given": {
          "type": "boolean"
        }
      }
    },
    "FormLabel": {
      "type": "string",
      "description": "The field's label on the published page when the post arrived.",
      "maxLength": 200
    },
    "FormRef": {
      "type": "object",
      "description": "Which Form was answered: the node, the surface (a page section's id or an entry body's fence id) and the Form's component id.",
      "additionalProperties": false,
      "required": [
        "nodeId",
        "surfaceId",
        "componentId"
      ],
      "properties": {
        "nodeId": {
          "$ref": "#/$defs/Id"
        },
        "surfaceId": {
          "type": "string",
          "maxLength": 48,
          "pattern": "^(?:[a-z]+_[A-Za-z0-9]{6,32}|[a-z][a-z0-9-]{0,40})$"
        },
        "componentId": {
          "$ref": "#/$defs/SurfaceComponentId"
        }
      }
    },
    "FormSubmissionId": {
      "type": "string",
      "description": "A submission's id: `fsub_` and 6–32 letters or digits.",
      "pattern": "^fsub_[A-Za-z0-9]{6,32}$"
    },
    "FormValue": {
      "description": "One answer. `personal` holds an email address or a phone number.",
      "oneOf": [
        {
          "type": "object",
          "title": "FormTextValue",
          "additionalProperties": false,
          "required": [
            "kind",
            "name",
            "label",
            "value"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "text"
              ]
            },
            "name": {
              "$ref": "#/$defs/FieldName"
            },
            "label": {
              "$ref": "#/$defs/FormLabel"
            },
            "value": {
              "type": "string",
              "maxLength": 5000
            }
          }
        },
        {
          "type": "object",
          "title": "FormPersonalValue",
          "additionalProperties": false,
          "required": [
            "kind",
            "name",
            "label",
            "type",
            "value"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "personal"
              ]
            },
            "name": {
              "$ref": "#/$defs/FieldName"
            },
            "label": {
              "$ref": "#/$defs/FormLabel"
            },
            "type": {
              "type": "string",
              "enum": [
                "email",
                "tel"
              ]
            },
            "value": {
              "type": "string",
              "maxLength": 254
            }
          }
        },
        {
          "type": "object",
          "title": "FormNumberValue",
          "additionalProperties": false,
          "required": [
            "kind",
            "name",
            "label",
            "value"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "number"
              ]
            },
            "name": {
              "$ref": "#/$defs/FieldName"
            },
            "label": {
              "$ref": "#/$defs/FormLabel"
            },
            "value": {
              "type": "number"
            }
          }
        },
        {
          "type": "object",
          "title": "FormDateValue",
          "additionalProperties": false,
          "required": [
            "kind",
            "name",
            "label",
            "value"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "date"
              ]
            },
            "name": {
              "$ref": "#/$defs/FieldName"
            },
            "label": {
              "$ref": "#/$defs/FormLabel"
            },
            "value": {
              "type": "string",
              "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$"
            }
          }
        },
        {
          "type": "object",
          "title": "FormChoicesValue",
          "additionalProperties": false,
          "required": [
            "kind",
            "name",
            "label",
            "values"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "choices"
              ]
            },
            "name": {
              "$ref": "#/$defs/FieldName"
            },
            "label": {
              "$ref": "#/$defs/FormLabel"
            },
            "values": {
              "type": "array",
              "maxItems": 50,
              "items": {
                "type": "string",
                "maxLength": 80
              }
            }
          }
        },
        {
          "type": "object",
          "title": "FormFlagValue",
          "additionalProperties": false,
          "required": [
            "kind",
            "name",
            "label",
            "value"
          ],
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "flag"
              ]
            },
            "name": {
              "$ref": "#/$defs/FieldName"
            },
            "label": {
              "$ref": "#/$defs/FormLabel"
            },
            "value": {
              "type": "boolean"
            }
          }
        }
      ]
    },
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "Locale": {
      "type": "string",
      "description": "BCP 47 language tag, e.g. en, tr, en-US.",
      "pattern": "^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$"
    },
    "Path": {
      "type": "string",
      "description": "Absolute URL path of a route the site owns: starts with '/', lower-case slug segments, no trailing slash except root.",
      "pattern": "^/(?:[a-z0-9]+(?:-[a-z0-9]+)*(?:/[a-z0-9]+(?:-[a-z0-9]+)*)*)?$",
      "maxLength": 1024
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "SurfaceComponentId": {
      "type": "string",
      "description": "A component's id, unique within its surface; `root` is the tree's root (RFC-0020 §1).",
      "pattern": "^[a-z][a-z0-9-]{0,40}$"
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const LiveFrameSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cloudhal.dev/schemas/v1/live-frame.schema.json",
  "title": "LiveFrame",
  "description": "RFC-0058 §2: one frame a live room (a document's WorkspaceRoom or a site's SiteLobby) sends or accepts, on a WebSocket or on the server-sent events and POST fallback. A protocol message: nothing stores it. Phase A's frames: `hello` and `presence` from clients; `welcome`, `presenceDelta`, `notice` and `build` from rooms. Phase B's: `claim`, `release`, `takeover` and `stop` from clients; `claimDelta`, `workDelta`, `digest` and `rejected` from rooms, and `welcome`'s `claims` and `workItems`. Phase C's: `fieldSet` and `patch` from clients; `fieldDelta`, `pagePatched` and `changed` from rooms. Phase D's (live bodies): `steps` from clients, `presence`'s `viewport` and `hello`'s `bodyVersion`; `accepted` and `bodySteps` from rooms, `welcome`'s `body`, and `rejected`'s `batchId` with the `resync` code. Later phases add variants. Every outgoing frame carries the room's `seq`, so a reconnecting client can say what it saw last.",
  "oneOf": [
    {
      "type": "object",
      "title": "LiveHelloFrame",
      "description": "Client → room, first frame on a connection: what it saw last, if it is reconnecting.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "hello"
          ]
        },
        "lastSeq": {
          "$ref": "#/$defs/LiveSeq"
        },
        "version": {
          "$ref": "#/$defs/LiveVersion"
        },
        "bodyVersion": {
          "$ref": "#/$defs/LiveBodyVersion",
          "description": "Phase D (§9): the body version the client holds. The room sends the `bodySteps` committed since, if its log still has them; otherwise `welcome`'s `body` carries the document."
        }
      }
    },
    {
      "type": "object",
      "title": "LivePresenceFrame",
      "description": "Client → room: where the person is and what they are doing. Clients send at most 10 per second; the room coalesces. The room fills the actor and the time from the connection, never from the frame. Phase D (§8): `viewport` is the part of the body the person can see, so the room sends them full carets only there.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "at",
        "activity"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "presence"
          ]
        },
        "at": {
          "$ref": "#/$defs/LiveLocator"
        },
        "activity": {
          "$ref": "#/$defs/LiveActivity"
        },
        "viewport": {
          "$ref": "#/$defs/LiveViewport"
        }
      }
    },
    {
      "type": "object",
      "title": "LiveWelcomeFrame",
      "description": "Room → client, the answer to `hello`: everyone present now, (phase B) the node's claims and work board, and (phase D) a body room's `body`. A lobby's entries are located at node level only.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "seq",
        "presence"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "welcome"
          ]
        },
        "seq": {
          "$ref": "#/$defs/LiveSeq"
        },
        "version": {
          "$ref": "#/$defs/LiveVersion"
        },
        "presence": {
          "type": "array",
          "maxItems": 1000,
          "items": {
            "$ref": "#/$defs/LivePresence"
          }
        },
        "claims": {
          "type": "array",
          "maxItems": 1000,
          "items": {
            "$ref": "#/$defs/LiveClaim"
          }
        },
        "workItems": {
          "type": "array",
          "description": "The node's work board (§6a.5): at most 200 items per node.",
          "maxItems": 200,
          "items": {
            "$ref": "#/$defs/LiveWorkItem"
          }
        },
        "body": {
          "$ref": "#/$defs/LiveWelcomeBody"
        }
      }
    },
    {
      "type": "object",
      "title": "LivePresenceDeltaFrame",
      "description": "Room → client: entries that appeared or changed, and actors that left. Batched every 50 ms.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "seq",
        "upsert",
        "remove"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "presenceDelta"
          ]
        },
        "seq": {
          "$ref": "#/$defs/LiveSeq"
        },
        "upsert": {
          "type": "array",
          "maxItems": 1000,
          "items": {
            "$ref": "#/$defs/LivePresence"
          }
        },
        "remove": {
          "type": "array",
          "description": "Entries that ended, by actor and node (a lobby's entries span nodes).",
          "maxItems": 1000,
          "items": {
            "$ref": "#/$defs/LivePresenceKey"
          }
        }
      }
    },
    {
      "type": "object",
      "title": "LiveNoticeFrame",
      "description": "Room → client: something the client must act on, by code. Phase A's codes: `live_off` (the site turned live off; use REST), `reload` (the editor schema changed), `rejoin` (the join is about to expire), `slow_down` (over a frame limit), `full` (the room or lobby is at its connection cap; poll instead). Phase B's codes are `LiveNotice`'s (`preempted`, `claim_granted`, `slow_down`, `downgraded_to_proposal`, `run_stopped`, `taken_over`, `claim_expired`, and since B4b `save_refused`) with the same fields, so every `LiveNotice` with `schemaVersion`, `kind` and `seq` added is a notice frame. Phase C adds `LiveNotice`'s `field_moved` (`field`, `value` as any JSON, `hash`, `by`) and `merged_live` (`fields`). Phase D (§4), in a body room: `saved` with `version` (a stored checkpoint holds every step of the body up to it, so *Saved* shows once it covers the client's last own step); `save_refused` with `version` (the store refused the checkpoint at that version; the room keeps its document and tries again) and, when the store named them, `blocks`; and `LiveNotice`'s `recovery_saved` (`rev`, `version`). Since #627, a page room tells its people `LiveNotice`'s `proposal_filed` (`proposalId`, `by`) when it files an agent's write as a page proposal or adds it to the run's branch; listeners never hear it. Later phases add codes.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "code"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "notice"
          ]
        },
        "seq": {
          "$ref": "#/$defs/LiveSeq"
        },
        "code": {
          "type": "string",
          "pattern": "^[a-z][a-z_]{0,63}$"
        },
        "retryAfterMs": {
          "type": "integer",
          "minimum": 0,
          "maximum": 3600000
        },
        "claimId": {
          "$ref": "#/$defs/LiveClaimId"
        },
        "blocks": {
          "type": "array",
          "minItems": 1,
          "maxItems": 1000,
          "items": {
            "$ref": "#/$defs/LiveBlockId"
          }
        },
        "by": {
          "$ref": "#/$defs/LiveActor"
        },
        "reason": {
          "$ref": "#/$defs/LiveDowngradeReason"
        },
        "holders": {
          "type": "array",
          "minItems": 1,
          "maxItems": 50,
          "items": {
            "$ref": "#/$defs/LiveActor"
          }
        },
        "runId": {
          "$ref": "#/$defs/LiveRunId"
        },
        "seqs": {
          "type": "array",
          "minItems": 1,
          "maxItems": 1000,
          "items": {
            "type": "integer",
            "minimum": 1
          }
        },
        "dropped": {
          "type": "boolean"
        },
        "field": {
          "$ref": "#/$defs/LiveFieldPath"
        },
        "value": {},
        "hash": {
          "$ref": "#/$defs/LiveValueHash"
        },
        "fields": {
          "type": "array",
          "minItems": 1,
          "maxItems": 100,
          "uniqueItems": true,
          "items": {
            "$ref": "#/$defs/LiveFieldPath"
          }
        },
        "version": {
          "$ref": "#/$defs/LiveBodyVersion"
        },
        "rev": {
          "$ref": "#/$defs/Revision"
        },
        "proposalId": {
          "$ref": "#/$defs/Id"
        }
      }
    },
    {
      "type": "object",
      "title": "LiveBuildFrame",
      "description": "Room → client: an RFC-0020 build event (AG-UI `STATE_SNAPSHOT`, `STATE_DELTA`, `CUSTOM`) for the page's Build view, wrapped unchanged.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "event"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "build"
          ]
        },
        "seq": {
          "$ref": "#/$defs/LiveSeq"
        },
        "event": {
          "type": "object",
          "description": "The build event as RFC-0020 defines it; its `type` names the event.",
          "additionalProperties": true
        }
      }
    },
    {
      "type": "object",
      "title": "LiveClaimFrame",
      "description": "Client → room (phase B): claim part of the node (§6). Overlap is checked now; the answer is a `claimDelta` with the claim, or `rejected` (`claim_conflict`, with the holders). The room fills the actor, the expiry and the fence.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "scope",
        "intent",
        "mode",
        "ttlSec"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "claim"
          ]
        },
        "scope": {
          "type": "array",
          "minItems": 1,
          "maxItems": 50,
          "items": {
            "$ref": "#/$defs/LiveLocator"
          }
        },
        "intent": {
          "$ref": "#/$defs/LiveIntent"
        },
        "mode": {
          "type": "string",
          "enum": [
            "soft",
            "exclusive"
          ]
        },
        "ttlSec": {
          "type": "integer",
          "description": "How long the claim lives without activity, at most 15 minutes.",
          "minimum": 1,
          "maximum": 900
        }
      }
    },
    {
      "type": "object",
      "title": "LiveReleaseFrame",
      "description": "Client → room (phase B): end one's own claim.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "claimId"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "release"
          ]
        },
        "claimId": {
          "$ref": "#/$defs/LiveClaimId"
        }
      }
    },
    {
      "type": "object",
      "title": "LiveTakeoverFrame",
      "description": "Client → room (phase B): an editor or above takes over someone else's claim (§6). The holder's unflushed work is checkpointed first and its principal is told.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "claimId"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "takeover"
          ]
        },
        "claimId": {
          "$ref": "#/$defs/LiveClaimId"
        }
      }
    },
    {
      "type": "object",
      "title": "LiveStopFrame",
      "description": "Client → room (phase B): Stop an agent run (§6), for the run's principal and editors and above. The run's claims end and its further writes are refused with `run_stopped`.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "runId"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "stop"
          ]
        },
        "runId": {
          "$ref": "#/$defs/LiveRunId"
        }
      }
    },
    {
      "type": "object",
      "title": "LiveFieldSetFrame",
      "description": "Client → room (phase C, §4): set one field (title, summary, SEO, a typed field) to `value` (any JSON; `null` clears it), last writer wins. `baseHash` is the hash of the value the client last saw; when it is stale and someone else changed the field in the last 5 seconds, nothing is set and the room answers `notice {code: \"field_moved\"}` with the current value. The room checks the value (RFC-0041), broadcasts it in a `fieldDelta` and commits it at the next checkpoint.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "field",
        "value",
        "baseHash"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "fieldSet"
          ]
        },
        "field": {
          "$ref": "#/$defs/LiveFieldPath"
        },
        "value": {},
        "baseHash": {
          "$ref": "#/$defs/LiveValueHash"
        }
      }
    },
    {
      "type": "object",
      "title": "LivePatchFrame",
      "description": "Client → room (phase C, §4): RFC 6902 operations on a page draft, as `patch_draft` takes them, run through its pipeline (policy, repair, validate) against the room's draft. `rev` is the draft the client based them on. The room answers a `batchId` it has seen with the answer it gave (§9). Committed ops come back to everyone as `pagePatched`; refused ones as `rejected` with the pointer.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "rev",
        "ops",
        "clientId",
        "batchId"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "patch"
          ]
        },
        "rev": {
          "$ref": "#/$defs/Revision"
        },
        "ops": {
          "type": "array",
          "minItems": 1,
          "maxItems": 500,
          "items": {
            "$ref": "#/$defs/LivePatchOp"
          }
        },
        "clientId": {
          "$ref": "#/$defs/LiveClientId"
        },
        "batchId": {
          "$ref": "#/$defs/LiveBatchId"
        }
      }
    },
    {
      "type": "object",
      "title": "LiveStepsFrame",
      "description": "Client → room (phase D, §4): a batch of ProseMirror steps on the body, made on the body at `version`. One batch is in flight per client; the room rebases a stale batch itself, commits the prefix that maps and passes its checks, and answers with `accepted` (the batch as committed), or `rejected {code: \"resync\"}`. A `batchId` it has answered gets the same answer again (§9). At most 1,000 steps, and the frame at most 256 KiB (§10), measured before it is read: a client with more sends the rest in its next batch.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "version",
        "steps",
        "clientId",
        "batchId"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "steps"
          ]
        },
        "version": {
          "$ref": "#/$defs/LiveBodyVersion"
        },
        "steps": {
          "type": "array",
          "minItems": 1,
          "maxItems": 1000,
          "items": {
            "$ref": "#/$defs/LiveBodyStep"
          }
        },
        "clientId": {
          "$ref": "#/$defs/LiveClientId"
        },
        "batchId": {
          "$ref": "#/$defs/LiveBatchId"
        }
      }
    },
    {
      "type": "object",
      "title": "LiveClaimDeltaFrame",
      "description": "Room → client (phase B): claims made or changed, and claims that ended, by id.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "seq",
        "upsert",
        "remove"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "claimDelta"
          ]
        },
        "seq": {
          "$ref": "#/$defs/LiveSeq"
        },
        "upsert": {
          "type": "array",
          "maxItems": 1000,
          "items": {
            "$ref": "#/$defs/LiveClaim"
          }
        },
        "remove": {
          "type": "array",
          "maxItems": 1000,
          "items": {
            "$ref": "#/$defs/LiveClaimId"
          }
        }
      }
    },
    {
      "type": "object",
      "title": "LiveWorkDeltaFrame",
      "description": "Room → client (phase B): work items posted or changed, and items removed, by id (§6a.5).",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "seq",
        "upsert",
        "remove"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "workDelta"
          ]
        },
        "seq": {
          "$ref": "#/$defs/LiveSeq"
        },
        "upsert": {
          "type": "array",
          "maxItems": 200,
          "items": {
            "$ref": "#/$defs/LiveWorkItem"
          }
        },
        "remove": {
          "type": "array",
          "maxItems": 200,
          "items": {
            "$ref": "#/$defs/LiveWorkItemId"
          }
        }
      }
    },
    {
      "type": "object",
      "title": "LiveDigestFrame",
      "description": "Room → listening agent (phase B, §6a.6): every second, what changed outside its subscribed scopes: the blocks changed since the last digest and how many are present.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "seq",
        "changedBlocks",
        "presenceCounts"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "digest"
          ]
        },
        "seq": {
          "$ref": "#/$defs/LiveSeq"
        },
        "changedBlocks": {
          "type": "array",
          "maxItems": 1000,
          "items": {
            "$ref": "#/$defs/LiveBlockId"
          }
        },
        "presenceCounts": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "people",
            "agents"
          ],
          "properties": {
            "people": {
              "type": "integer",
              "minimum": 0
            },
            "agents": {
              "type": "integer",
              "minimum": 0
            }
          }
        }
      }
    },
    {
      "type": "object",
      "title": "LiveRejectedFrame",
      "description": "Room → client (phase B): the client's last operation was refused, by code (`claimed`, `claim_conflict`, `run_stopped`, …), with what it concerned in `issues`. `batchId` names the `patch` or `steps` batch it answers. `resync` (phases C and D): the room cannot take the batch where it stands; nothing of it was applied. For a body batch the issue's code says why: `ahead` (the room does not know `version`), `too_old` (`version` is past its rebase window) or `invalid` (a step does not fit the body's schema). The client sends `hello {bodyVersion}` and resends what it still holds.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "seq",
        "code",
        "issues"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "rejected"
          ]
        },
        "seq": {
          "$ref": "#/$defs/LiveSeq"
        },
        "code": {
          "$ref": "#/$defs/LiveCode"
        },
        "issues": {
          "type": "array",
          "maxItems": 100,
          "items": {
            "$ref": "#/$defs/LiveIssue"
          }
        },
        "batchId": {
          "$ref": "#/$defs/LiveBatchId"
        }
      }
    },
    {
      "type": "object",
      "title": "LiveFieldDeltaFrame",
      "description": "Room → client (phase C, §4): fields set, each with its new value, the value's hash, who set it and when. Batched every 50 ms; a field set twice in a batch appears once, with its last value.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "seq",
        "fields"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "fieldDelta"
          ]
        },
        "seq": {
          "$ref": "#/$defs/LiveSeq"
        },
        "fields": {
          "type": "array",
          "minItems": 1,
          "maxItems": 100,
          "items": {
            "$ref": "#/$defs/LiveFieldChange"
          }
        }
      }
    },
    {
      "type": "object",
      "title": "LivePagePatchedFrame",
      "description": "Room → client (phase C, §4): a page patch the room committed, as applied after repairs, and the draft's `rev` it made. `clientId` and `batchId` name the `patch` frame it answers; a patch from an agent's `patch_draft` has none.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "seq",
        "rev",
        "ops",
        "actor"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "pagePatched"
          ]
        },
        "seq": {
          "$ref": "#/$defs/LiveSeq"
        },
        "rev": {
          "$ref": "#/$defs/Revision"
        },
        "ops": {
          "type": "array",
          "minItems": 1,
          "maxItems": 500,
          "items": {
            "$ref": "#/$defs/LivePatchOp"
          }
        },
        "actor": {
          "$ref": "#/$defs/LiveActor"
        },
        "clientId": {
          "$ref": "#/$defs/LiveClientId"
        },
        "batchId": {
          "$ref": "#/$defs/LiveBatchId"
        }
      }
    },
    {
      "type": "object",
      "title": "LiveChangedFrame",
      "description": "Room → client (phase C, §5): a write that did not go through the room (a REST save, an import, `cloudhal push`, a field operation) committed `rev`. `changed` locates what it changed; the room has taken it into its document, and steps or a `fieldDelta` attributed to `actor` follow.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "seq",
        "rev",
        "changed",
        "actor",
        "via"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "changed"
          ]
        },
        "seq": {
          "$ref": "#/$defs/LiveSeq"
        },
        "rev": {
          "$ref": "#/$defs/Revision"
        },
        "changed": {
          "type": "array",
          "minItems": 1,
          "maxItems": 1000,
          "items": {
            "$ref": "#/$defs/LiveLocator"
          }
        },
        "actor": {
          "$ref": "#/$defs/LiveActor"
        },
        "via": {
          "$ref": "#/$defs/LiveWriteVia"
        }
      }
    },
    {
      "type": "object",
      "title": "LiveAcceptedFrame",
      "description": "Room → the client that sent a `steps` batch (phase D, §4): the batch as committed. `steps` start at `version` (they take the body to `version` plus their count) and are the batch rebased over what others committed since it was made; the client drops its own steps and takes these in their place, so nothing is applied twice. `refused` steps at the end of the batch were not committed (each step depends on the ones before it), for `code`: `unmappable` (they no longer apply), `schema` or `profile` (a step would break the body's schema or RFC-0014's profile), `too_large` (it would grow the body past its limits), or the code of the room's policy under the sender (`refused` when it gives none). A batch refused whole has no `steps`. Everyone else gets the steps as `bodySteps`.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "seq",
        "version",
        "clientId",
        "batchId",
        "steps"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "accepted"
          ]
        },
        "seq": {
          "$ref": "#/$defs/LiveSeq"
        },
        "version": {
          "$ref": "#/$defs/LiveBodyVersion"
        },
        "clientId": {
          "$ref": "#/$defs/LiveClientId"
        },
        "batchId": {
          "$ref": "#/$defs/LiveBatchId"
        },
        "steps": {
          "type": "array",
          "maxItems": 1000,
          "items": {
            "$ref": "#/$defs/LiveBodyStep"
          }
        },
        "refused": {
          "type": "integer",
          "description": "How many steps at the end of the batch were refused; absent or 0 when none were.",
          "minimum": 0,
          "maximum": 1000
        },
        "code": {
          "$ref": "#/$defs/LiveCode"
        }
      }
    },
    {
      "type": "object",
      "title": "LiveBodyStepsFrame",
      "description": "Room → client (phase D, §4): steps others committed to the body, starting at `version`, by `actor`: a person's batch (with its `clientId` and `batchId`), an agent's `edit_body` as minimal-range steps, or a write from outside the room (§5, after a `changed`). A client whose version is not `version` has missed steps and sends `hello {bodyVersion}`.",
      "additionalProperties": false,
      "required": [
        "schemaVersion",
        "kind",
        "seq",
        "version",
        "steps",
        "actor"
      ],
      "properties": {
        "schemaVersion": {
          "$ref": "#/$defs/SchemaVersion"
        },
        "kind": {
          "type": "string",
          "enum": [
            "bodySteps"
          ]
        },
        "seq": {
          "$ref": "#/$defs/LiveSeq"
        },
        "version": {
          "$ref": "#/$defs/LiveBodyVersion"
        },
        "steps": {
          "type": "array",
          "minItems": 1,
          "maxItems": 1000,
          "items": {
            "$ref": "#/$defs/LiveBodyStep"
          }
        },
        "actor": {
          "$ref": "#/$defs/LiveActor"
        },
        "clientId": {
          "$ref": "#/$defs/LiveClientId"
        },
        "batchId": {
          "$ref": "#/$defs/LiveBatchId"
        }
      }
    }
  ],
  "$defs": {
    "Actor": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "kind",
        "id"
      ],
      "properties": {
        "kind": {
          "$ref": "#/$defs/ActorKind"
        },
        "id": {
          "$ref": "#/$defs/Id"
        },
        "name": {
          "type": "string",
          "maxLength": 200
        }
      }
    },
    "ActorKind": {
      "type": "string",
      "description": "Who performed an action. Humans and agents share one actor model so the policy engine treats them uniformly.",
      "enum": [
        "human",
        "agent",
        "system"
      ]
    },
    "AuditChannel": {
      "type": "string",
      "description": "How a write reached the server, as the server saw it (RFC-0061): a person's session, the REST API with a key, an MCP client, a scheduled run, or the deployment token. Never client-supplied.",
      "enum": [
        "studio",
        "rest",
        "mcp",
        "schedule",
        "cli"
      ]
    },
    "Id": {
      "type": "string",
      "description": "Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.",
      "pattern": "^[a-z]+_[A-Za-z0-9]{6,32}$",
      "minLength": 8,
      "maxLength": 48
    },
    "LiveActivity": {
      "type": "string",
      "description": "RFC-0058 §3: what someone is doing. People send `viewing`, `editing` and `idle`; the room derives `stalled`; agents' activity comes from the tool they called.",
      "enum": [
        "viewing",
        "editing",
        "reviewing",
        "drafting",
        "waiting_approval",
        "idle",
        "stalled"
      ]
    },
    "LiveActor": {
      "type": "object",
      "description": "RFC-0058 §1: who a live room shows, a person or an agent. Never an email. Signed by the server (an agent's comes from its credential, a person's from the session); clients never supply it. Agents always show their principal, mode and run.",
      "additionalProperties": false,
      "required": [
        "kind",
        "id",
        "name",
        "color"
      ],
      "properties": {
        "kind": {
          "$ref": "#/$defs/ActorKind"
        },
        "id": {
          "$ref": "#/$defs/Id"
        },
        "name": {
          "type": "string",
          "maxLength": 200,
          "pattern": "^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$"
        },
        "color": {
          "type": "string",
          "pattern": "^#[0-9a-f]{6}$"
        },
        "avatar": {
          "type": "string",
          "description": "An asset URL for a person's avatar. Never shown for agents, which carry a fixed agent glyph.",
          "maxLength": 2048
        },
        "principal": {
          "$ref": "#/$defs/Actor",
          "description": "Agents: the person or automation the agent acts for."
        },
        "runId": {
          "type": "string",
          "description": "Agents: the run the call belongs to (a session run from `open_run`, or an automation's run), so presence can be grouped by run.",
          "pattern": "^run_[A-Za-z0-9]{6,32}$"
        },
        "mode": {
          "type": "string",
          "description": "Agents: the agent mode the policy engine applied (ADR-0015).",
          "enum": [
            "plan",
            "manual",
            "edits",
            "auto",
            "bypass"
          ]
        },
        "client": {
          "type": "string",
          "description": "The channel (`studio`, `rest`, `mcp`, `schedule`, `cli`), and for MCP the client's name after a space.",
          "maxLength": 100,
          "pattern": "^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$"
        }
      }
    },
    "LiveBatchId": {
      "type": "string",
      "description": "RFC-0058 §4, §9: a client's batch, unique across reloads (`<clientId>:<session>:<n>`); the room answers a batch id it has seen with the answer it gave.",
      "maxLength": 200,
      "pattern": "^[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)*$"
    },
    "LiveBlockId": {
      "type": "string",
      "description": "A body block's id (RFC-0014 §3).",
      "pattern": "^blk_[0-9A-Za-z]{8,24}$"
    },
    "LiveBodyAttrs": {
      "type": "object",
      "description": "A node's or mark's attributes by name, any JSON each (`blockId` is `null` on a block typed since the last checkpoint).",
      "maxProperties": 50,
      "additionalProperties": {}
    },
    "LiveBodyDoc": {
      "type": "object",
      "description": "RFC-0058 §4: a body as a ProseMirror document (`Node.toJSON()`) in `@cloudhal/core-ts/body-doc`'s schema, its top-level blocks carrying their `blockId`. At most 5,000 top-level blocks (§10: bodies over it stay on REST saves).",
      "additionalProperties": false,
      "required": [
        "type",
        "content"
      ],
      "properties": {
        "type": {
          "type": "string",
          "enum": [
            "doc"
          ]
        },
        "attrs": {
          "$ref": "#/$defs/LiveBodyAttrs"
        },
        "content": {
          "type": "array",
          "minItems": 1,
          "maxItems": 5000,
          "items": {
            "$ref": "#/$defs/LiveBodyNode"
          }
        }
      }
    },
    "LiveBodyMark": {
      "type": "object",
      "description": "One ProseMirror mark as `Mark.toJSON()` writes it (`bold`, `link` with its `href`, …).",
      "additionalProperties": false,
      "required": [
        "type"
      ],
      "properties": {
        "type": {
          "$ref": "#/$defs/LiveBodyTypeName"
        },
        "attrs": {
          "$ref": "#/$defs/LiveBodyAttrs"
        }
      }
    },
    "LiveBodyNode": {
      "type": "object",
      "description": "One ProseMirror node as `Node.toJSON()` writes it: a type, its attributes, its children, its marks, and a text node's `text`. The room checks it against the body's schema when it reads a step (`Step.fromJSON`); this contract checks its shape.",
      "additionalProperties": false,
      "required": [
        "type"
      ],
      "properties": {
        "type": {
          "$ref": "#/$defs/LiveBodyTypeName"
        },
        "attrs": {
          "$ref": "#/$defs/LiveBodyAttrs"
        },
        "content": {
          "type": "array",
          "maxItems": 10000,
          "items": {
            "$ref": "#/$defs/LiveBodyNode"
          }
        },
        "marks": {
          "type": "array",
          "maxItems": 50,
          "items": {
            "$ref": "#/$defs/LiveBodyMark"
          }
        },
        "text": {
          "type": "string",
          "minLength": 1
        }
      }
    },
    "LiveBodySlice": {
      "type": "object",
      "description": "The content a replace step inserts (`Slice.toJSON()`): nodes, and how deep the slice is open at each end. ProseMirror leaves an empty slice out of the step.",
      "additionalProperties": false,
      "required": [
        "content"
      ],
      "properties": {
        "content": {
          "type": "array",
          "maxItems": 10000,
          "items": {
            "$ref": "#/$defs/LiveBodyNode"
          }
        },
        "openStart": {
          "type": "integer",
          "minimum": 0
        },
        "openEnd": {
          "type": "integer",
          "minimum": 0
        }
      }
    },
    "LiveBodyStep": {
      "description": "RFC-0058 §4: one ProseMirror step as `Step.toJSON()` writes it, one variant per `stepType` (prosemirror-transform's registered steps). Positions are offsets in the body at the step's place in its batch. The room reads it with `Step.fromJSON` against the body's schema; one that does not fit answers `resync` (`invalid`).",
      "oneOf": [
        {
          "type": "object",
          "title": "LiveBodyReplaceStep",
          "additionalProperties": false,
          "required": [
            "stepType",
            "from",
            "to"
          ],
          "properties": {
            "stepType": {
              "type": "string",
              "enum": [
                "replace"
              ]
            },
            "from": {
              "type": "integer",
              "minimum": 0
            },
            "to": {
              "type": "integer",
              "minimum": 0
            },
            "slice": {
              "$ref": "#/$defs/LiveBodySlice"
            },
            "structure": {
              "type": "boolean"
            }
          }
        },
        {
          "type": "object",
          "title": "LiveBodyReplaceAroundStep",
          "additionalProperties": false,
          "required": [
            "stepType",
            "from",
            "to",
            "gapFrom",
            "gapTo",
            "insert"
          ],
          "properties": {
            "stepType": {
              "type": "string",
              "enum": [
                "replaceAround"
              ]
            },
            "from": {
              "type": "integer",
              "minimum": 0
            },
            "to": {
              "type": "integer",
              "minimum": 0
            },
            "gapFrom": {
              "type": "integer",
              "minimum": 0
            },
            "gapTo": {
              "type": "integer",
              "minimum": 0
            },
            "insert": {
              "type": "integer",
              "minimum": 0
            },
            "slice": {
              "$ref": "#/$defs/LiveBodySlice"
            },
            "structure": {
              "type": "boolean"
            }
          }
        },
        {
          "type": "object",
          "title": "LiveBodyAddMarkStep",
          "additionalProperties": false,
          "required": [
            "stepType",
            "mark",
            "from",
            "to"
          ],
          "properties": {
            "stepType": {
              "type": "string",
              "enum": [
                "addMark"
              ]
            },
            "mark": {
              "$ref": "#/$defs/LiveBodyMark"
            },
            "from": {
              "type": "integer",
              "minimum": 0
            },
            "to": {
              "type": "integer",
              "minimum": 0
            }
          }
        },
        {
          "type": "object",
          "title": "LiveBodyRemoveMarkStep",
          "additionalProperties": false,
          "required": [
            "stepType",
            "mark",
            "from",
            "to"
          ],
          "properties": {
            "stepType": {
              "type": "string",
              "enum": [
                "removeMark"
              ]
            },
            "mark": {
              "$ref": "#/$defs/LiveBodyMark"
            },
            "from": {
              "type": "integer",
              "minimum": 0
            },
            "to": {
              "type": "integer",
              "minimum": 0
            }
          }
        },
        {
          "type": "object",
          "title": "LiveBodyAddNodeMarkStep",
          "additionalProperties": false,
          "required": [
            "stepType",
            "pos",
            "mark"
          ],
          "properties": {
            "stepType": {
              "type": "string",
              "enum": [
                "addNodeMark"
              ]
            },
            "pos": {
              "type": "integer",
              "minimum": 0
            },
            "mark": {
              "$ref": "#/$defs/LiveBodyMark"
            }
          }
        },
        {
          "type": "object",
          "title": "LiveBodyRemoveNodeMarkStep",
          "additionalProperties": false,
          "required": [
            "stepType",
            "pos",
            "mark"
          ],
          "properties": {
            "stepType": {
              "type": "string",
              "enum": [
                "removeNodeMark"
              ]
            },
            "pos": {
              "type": "integer",
              "minimum": 0
            },
            "mark": {
              "$ref": "#/$defs/LiveBodyMark"
            }
          }
        },
        {
          "type": "object",
          "title": "LiveBodyAttrStep",
          "additionalProperties": false,
          "required": [
            "stepType",
            "pos",
            "attr",
            "value"
          ],
          "properties": {
            "stepType": {
              "type": "string",
              "enum": [
                "attr"
              ]
            },
            "pos": {
              "type": "integer",
              "minimum": 0
            },
            "attr": {
              "type": "string",
              "minLength": 1,
              "maxLength": 64
            },
            "value": {}
          }
        },
        {
          "type": "object",
          "title": "LiveBodyDocAttrStep",
          "additionalProperties": false,
          "required": [
            "stepType",
            "attr",
            "value"
          ],
          "properties": {
            "stepType": {
              "type": "string",
              "enum": [
                "docAttr"
              ]
            },
            "attr": {
              "type": "string",
              "minLength": 1,
              "maxLength": 64
            },
            "value": {}
          }
        }
      ]
    },
    "LiveBodyTypeName": {
      "type": "string",
      "description": "A node or mark type of the body's schema (`paragraph`, `bulletList`, `bold`, …).",
      "pattern": "^[A-Za-z][A-Za-z0-9_]{0,63}$"
    },
    "LiveBodyVersion": {
      "type": "integer",
      "description": "RFC-0058 §4: a live body's version, prosemirror-collab's: how many steps the room has committed to the body. Dense, unlike a room's `LiveVersion`: a batch based on version `v` whose `n` steps are committed takes the body from `v` to `v + n`, and clients count from it. A room that loads the body from the store without its op log starts a new count, and a client ahead of it resyncs.",
      "minimum": 0
    },
    "LiveClaim": {
      "type": "object",
      "description": "RFC-0058 §1, §6: a lease on part of a node, held by a person or an agent. Overlap is checked when it is made; soft claims are advisory, exclusive claims refuse other actors' room operations on the scope. It renews on activity and expires at `expiresAt`. `fence` records the node's `rev` and the scope's block hashes at claim time.",
      "additionalProperties": false,
      "required": [
        "id",
        "actor",
        "scope",
        "intent",
        "mode",
        "expiresAt",
        "fence"
      ],
      "properties": {
        "id": {
          "$ref": "#/$defs/LiveClaimId"
        },
        "actor": {
          "$ref": "#/$defs/LiveActor"
        },
        "workItem": {
          "$ref": "#/$defs/LiveWorkItemId",
          "description": "The work item this claim takes, if any (§6a.5)."
        },
        "scope": {
          "type": "array",
          "minItems": 1,
          "maxItems": 50,
          "items": {
            "$ref": "#/$defs/LiveLocator"
          }
        },
        "intent": {
          "$ref": "#/$defs/LiveIntent"
        },
        "mode": {
          "type": "string",
          "enum": [
            "soft",
            "exclusive"
          ]
        },
        "expiresAt": {
          "$ref": "#/$defs/Timestamp"
        },
        "fence": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "rev"
          ],
          "properties": {
            "rev": {
              "$ref": "#/$defs/Revision"
            },
            "hashes": {
              "type": "object",
              "description": "The scope's block hashes at claim time, by block id (lower-case hex SHA-256, as `BodyBlock.hash`).",
              "additionalProperties": {
                "type": "string",
                "pattern": "^[0-9a-f]{64}$"
              }
            }
          }
        }
      }
    },
    "LiveClaimId": {
      "type": "string",
      "description": "RFC-0058 §1: a claim's id.",
      "pattern": "^clm_[0-9A-Za-z]{8,24}$"
    },
    "LiveClientId": {
      "type": "string",
      "description": "RFC-0058 §4: the editor instance that sent a batch, chosen by the client.",
      "pattern": "^[A-Za-z0-9_-]{1,64}$"
    },
    "LiveCode": {
      "type": "string",
      "description": "A machine-readable code, lower snake case.",
      "pattern": "^[a-z][a-z_]{0,63}$"
    },
    "LiveDowngradeReason": {
      "type": "string",
      "description": "RFC-0058 §6: why an `apply` became a proposal: a person occupies (`occupied`) or claims (`claimed`) a target block, the entry's owner is present (`owner_present`), or the run's ops were gathered into one proposal (`run_branch`).",
      "enum": [
        "occupied",
        "claimed",
        "owner_present",
        "run_branch"
      ]
    },
    "LiveFieldChange": {
      "type": "object",
      "description": "RFC-0058 §4: a field's new value in a `fieldDelta` (any JSON; `null` when it was cleared), its hash (the next `fieldSet`'s `baseHash`), who set it and when.",
      "additionalProperties": false,
      "required": [
        "field",
        "value",
        "hash",
        "actor",
        "at"
      ],
      "properties": {
        "field": {
          "$ref": "#/$defs/LiveFieldPath"
        },
        "value": {},
        "hash": {
          "$ref": "#/$defs/LiveValueHash"
        },
        "actor": {
          "$ref": "#/$defs/LiveActor"
        },
        "at": {
          "$ref": "#/$defs/Timestamp"
        }
      }
    },
    "LiveFieldPath": {
      "type": "string",
      "description": "RFC-0058 §4: a node's field a live room sets as a whole, last writer wins, named as `LiveLocator.field` names it: `title`, `summary`, `seo.description`, `fields.price`. One to three dot-separated keys, each a field key's shape (lower camel case, at most 40 characters).",
      "maxLength": 200,
      "pattern": "^[a-z][A-Za-z0-9]{0,39}(?:\\.[a-z][A-Za-z0-9]{0,39}){0,2}$"
    },
    "LiveIntent": {
      "type": "string",
      "description": "RFC-0058 §6: what a claim or work item is for, in a few words (\"Rewriting §3 for tone\"). Shown to people as text, never acted on.",
      "maxLength": 280,
      "pattern": "^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$"
    },
    "LiveIssue": {
      "type": "object",
      "description": "One thing a `rejected` frame concerns: a block, a JSON Pointer, a field or a claim, and for a conflict the actors holding it.",
      "additionalProperties": false,
      "required": [
        "code"
      ],
      "properties": {
        "code": {
          "$ref": "#/$defs/LiveCode"
        },
        "block": {
          "$ref": "#/$defs/LiveBlockId"
        },
        "pointer": {
          "type": "string",
          "description": "A JSON Pointer inside a section or surface.",
          "maxLength": 1024
        },
        "field": {
          "type": "string",
          "maxLength": 200
        },
        "claimId": {
          "$ref": "#/$defs/LiveClaimId"
        },
        "holders": {
          "type": "array",
          "maxItems": 50,
          "items": {
            "$ref": "#/$defs/LiveActor"
          }
        }
      }
    },
    "LiveLocator": {
      "type": "object",
      "description": "RFC-0058 §1: where someone is, coarse to fine. `range` offsets are positions in the room's document at the frame's `version`.",
      "additionalProperties": false,
      "required": [
        "siteId",
        "node"
      ],
      "properties": {
        "siteId": {
          "$ref": "#/$defs/Id"
        },
        "node": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "kind",
            "id"
          ],
          "properties": {
            "kind": {
              "$ref": "#/$defs/LiveNodeKind"
            },
            "id": {
              "$ref": "#/$defs/Id"
            }
          }
        },
        "locale": {
          "$ref": "#/$defs/Locale"
        },
        "field": {
          "type": "string",
          "description": "The field: `title`, `summary`, `fields.price`, `body`, `sections`.",
          "maxLength": 200
        },
        "block": {
          "type": "string",
          "pattern": "^blk_[0-9A-Za-z]{8,24}$"
        },
        "pointer": {
          "type": "string",
          "description": "A JSON Pointer inside a section or surface.",
          "maxLength": 1024
        },
        "range": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "anchor",
            "head"
          ],
          "properties": {
            "anchor": {
              "type": "integer",
              "minimum": 0
            },
            "head": {
              "type": "integer",
              "minimum": 0
            }
          }
        }
      }
    },
    "LiveNodeKind": {
      "type": "string",
      "description": "RFC-0058 §2: the kinds of node a live room serves.",
      "enum": [
        "entry",
        "page",
        "menu",
        "term",
        "site"
      ]
    },
    "LiveNotice": {
      "description": "RFC-0058 §6, §6a: something about a node an agent or a client must act on, by `code`. MCP replies on a live node carry these in `structuredContent.notices[]`; a room sends the same fields in a `notice` frame. Filled by the server only, never agent-written prose.",
      "oneOf": [
        {
          "type": "object",
          "title": "LivePreemptedNotice",
          "description": "A person's steps touched blocks inside the agent's claim; that part of the claim ended. Re-read before writing those blocks again.",
          "additionalProperties": false,
          "required": [
            "code",
            "claimId",
            "blocks",
            "by"
          ],
          "properties": {
            "code": {
              "type": "string",
              "enum": [
                "preempted"
              ]
            },
            "claimId": {
              "$ref": "#/$defs/LiveClaimId"
            },
            "blocks": {
              "type": "array",
              "minItems": 1,
              "maxItems": 1000,
              "items": {
                "$ref": "#/$defs/LiveBlockId"
              }
            },
            "by": {
              "$ref": "#/$defs/LiveActor"
            }
          }
        },
        {
          "type": "object",
          "title": "LiveClaimGrantedNotice",
          "description": "A queued claim (`claim_work {wait: true}`) was granted (§6a.4).",
          "additionalProperties": false,
          "required": [
            "code",
            "claimId"
          ],
          "properties": {
            "code": {
              "type": "string",
              "enum": [
                "claim_granted"
              ]
            },
            "claimId": {
              "$ref": "#/$defs/LiveClaimId"
            }
          }
        },
        {
          "type": "object",
          "title": "LiveSlowDownNotice",
          "description": "Over a frame limit or the agent's op budget (§6a.7): wait `retryAfterMs` before the next write. Not an error.",
          "additionalProperties": false,
          "required": [
            "code",
            "retryAfterMs"
          ],
          "properties": {
            "code": {
              "type": "string",
              "enum": [
                "slow_down"
              ]
            },
            "retryAfterMs": {
              "type": "integer",
              "minimum": 0,
              "maximum": 3600000
            }
          }
        },
        {
          "type": "object",
          "title": "LiveDowngradedNotice",
          "description": "An `apply` became a proposal (§6), for `reason`. `holders` are the people (or the others present) it gave way to.",
          "additionalProperties": false,
          "required": [
            "code",
            "reason",
            "holders"
          ],
          "properties": {
            "code": {
              "type": "string",
              "enum": [
                "downgraded_to_proposal"
              ]
            },
            "reason": {
              "$ref": "#/$defs/LiveDowngradeReason"
            },
            "holders": {
              "type": "array",
              "minItems": 1,
              "maxItems": 50,
              "items": {
                "$ref": "#/$defs/LiveActor"
              }
            }
          }
        },
        {
          "type": "object",
          "title": "LiveRunStoppedNotice",
          "description": "Someone pressed Stop on the run (§6): its claims ended and its further writes are refused. What it already applied stays for review.",
          "additionalProperties": false,
          "required": [
            "code",
            "runId"
          ],
          "properties": {
            "code": {
              "type": "string",
              "enum": [
                "run_stopped"
              ]
            },
            "runId": {
              "$ref": "#/$defs/LiveRunId"
            },
            "by": {
              "$ref": "#/$defs/LiveActor"
            }
          }
        },
        {
          "type": "object",
          "title": "LiveTakenOverNotice",
          "description": "An editor or above took over the claim (§6): it ended, and `by` holds its scope now. Sent to the holder and its principal. Re-read before writing that scope again.",
          "additionalProperties": false,
          "required": [
            "code",
            "claimId",
            "by"
          ],
          "properties": {
            "code": {
              "type": "string",
              "enum": [
                "taken_over"
              ]
            },
            "claimId": {
              "$ref": "#/$defs/LiveClaimId"
            },
            "by": {
              "$ref": "#/$defs/LiveActor"
            }
          }
        },
        {
          "type": "object",
          "title": "LiveClaimExpiredNotice",
          "description": "The claim expired without activity; a work item it took is `planned` again.",
          "additionalProperties": false,
          "required": [
            "code",
            "claimId"
          ],
          "properties": {
            "code": {
              "type": "string",
              "enum": [
                "claim_expired"
              ]
            },
            "claimId": {
              "$ref": "#/$defs/LiveClaimId"
            }
          }
        },
        {
          "type": "object",
          "title": "LiveSaveRefusedNotice",
          "description": "RFC-0058 §4, §6a.3: the room could not save some of the agent's ops (`seqs`, their places in the room's log). `dropped`: an outside write changed what they wrote, so they are gone; read the node again and redo them. Otherwise the store refused the checkpoint and the room keeps them and tries again.",
          "additionalProperties": false,
          "required": [
            "code",
            "seqs",
            "dropped"
          ],
          "properties": {
            "code": {
              "type": "string",
              "enum": [
                "save_refused"
              ]
            },
            "seqs": {
              "type": "array",
              "minItems": 1,
              "maxItems": 1000,
              "items": {
                "type": "integer",
                "minimum": 1
              }
            },
            "dropped": {
              "type": "boolean"
            }
          }
        },
        {
          "type": "object",
          "title": "LiveFieldMovedNotice",
          "description": "RFC-0058 §4: a `fieldSet`'s `baseHash` was stale and `by` changed the field in the last 5 seconds, so nothing was set. `value` (any JSON, `null` when the field has none) and `hash` are the field's current value and its hash; set it again from them.",
          "additionalProperties": false,
          "required": [
            "code",
            "field",
            "value",
            "hash",
            "by"
          ],
          "properties": {
            "code": {
              "type": "string",
              "enum": [
                "field_moved"
              ]
            },
            "field": {
              "$ref": "#/$defs/LiveFieldPath"
            },
            "value": {},
            "hash": {
              "$ref": "#/$defs/LiveValueHash"
            },
            "by": {
              "$ref": "#/$defs/LiveActor"
            }
          }
        },
        {
          "type": "object",
          "title": "LiveMergedLiveNotice",
          "description": "RFC-0058 §5: a write from outside the room changed `fields` that the room had changed too since its last checkpoint. The room's values won for those fields; the write's other changes were taken. Read the node again to see them.",
          "additionalProperties": false,
          "required": [
            "code",
            "fields"
          ],
          "properties": {
            "code": {
              "type": "string",
              "enum": [
                "merged_live"
              ]
            },
            "fields": {
              "type": "array",
              "minItems": 1,
              "maxItems": 100,
              "uniqueItems": true,
              "items": {
                "$ref": "#/$defs/LiveFieldPath"
              }
            }
          }
        },
        {
          "type": "object",
          "title": "LiveRecoverySavedNotice",
          "description": "RFC-0058 §4: the store refused the room's checkpoints of a body for an hour, so the room wrote its document as revision `rev` without validation (a recovery revision), holding every step up to `version`. Nothing was dropped; an editor fixes what validation refuses, or rolls back to an earlier snapshot.",
          "additionalProperties": false,
          "required": [
            "code",
            "rev",
            "version"
          ],
          "properties": {
            "code": {
              "type": "string",
              "enum": [
                "recovery_saved"
              ]
            },
            "rev": {
              "$ref": "#/$defs/Revision"
            },
            "version": {
              "$ref": "#/$defs/LiveBodyVersion"
            }
          }
        },
        {
          "type": "object",
          "title": "LiveProposalFiledNotice",
          "description": "RFC-0058 §6 (#627): the room filed `by`'s write to its page as page proposal `proposalId`, or added it to the run's branch there. Sent to the people in the room, so their list of the page's proposals is asked again; agents hear `downgraded_to_proposal` in their reply instead.",
          "additionalProperties": false,
          "required": [
            "code",
            "proposalId",
            "by"
          ],
          "properties": {
            "code": {
              "type": "string",
              "enum": [
                "proposal_filed"
              ]
            },
            "proposalId": {
              "$ref": "#/$defs/Id"
            },
            "by": {
              "$ref": "#/$defs/LiveActor"
            }
          }
        }
      ]
    },
    "LiveNotices": {
      "type": "array",
      "description": "RFC-0058 §6: the notices an MCP reply on a live node carries in `structuredContent.notices[]` (phase B4a).",
      "maxItems": 50,
      "items": {
        "$ref": "#/$defs/LiveNotice"
      }
    },
    "LivePatchOp": {
      "description": "RFC 6902: one JSON Patch operation on a page, as `patch_draft` takes it: a JSON Pointer `path` under `/title`, `/sections` or `/seo`, `from` for `move` and `copy`, `value` for `add`, `replace` and `test`.",
      "oneOf": [
        {
          "type": "object",
          "title": "LivePatchAdd",
          "additionalProperties": false,
          "required": [
            "op",
            "path",
            "value"
          ],
          "properties": {
            "op": {
              "type": "string",
              "enum": [
                "add"
              ]
            },
            "path": {
              "$ref": "#/$defs/LivePointer"
            },
            "value": {}
          }
        },
        {
          "type": "object",
          "title": "LivePatchRemove",
          "additionalProperties": false,
          "required": [
            "op",
            "path"
          ],
          "properties": {
            "op": {
              "type": "string",
              "enum": [
                "remove"
              ]
            },
            "path": {
              "$ref": "#/$defs/LivePointer"
            }
          }
        },
        {
          "type": "object",
          "title": "LivePatchReplace",
          "additionalProperties": false,
          "required": [
            "op",
            "path",
            "value"
          ],
          "properties": {
            "op": {
              "type": "string",
              "enum": [
                "replace"
              ]
            },
            "path": {
              "$ref": "#/$defs/LivePointer"
            },
            "value": {}
          }
        },
        {
          "type": "object",
          "title": "LivePatchMove",
          "additionalProperties": false,
          "required": [
            "op",
            "from",
            "path"
          ],
          "properties": {
            "op": {
              "type": "string",
              "enum": [
                "move"
              ]
            },
            "from": {
              "$ref": "#/$defs/LivePointer"
            },
            "path": {
              "$ref": "#/$defs/LivePointer"
            }
          }
        },
        {
          "type": "object",
          "title": "LivePatchCopy",
          "additionalProperties": false,
          "required": [
            "op",
            "from",
            "path"
          ],
          "properties": {
            "op": {
              "type": "string",
              "enum": [
                "copy"
              ]
            },
            "from": {
              "$ref": "#/$defs/LivePointer"
            },
            "path": {
              "$ref": "#/$defs/LivePointer"
            }
          }
        },
        {
          "type": "object",
          "title": "LivePatchTest",
          "additionalProperties": false,
          "required": [
            "op",
            "path",
            "value"
          ],
          "properties": {
            "op": {
              "type": "string",
              "enum": [
                "test"
              ]
            },
            "path": {
              "$ref": "#/$defs/LivePointer"
            },
            "value": {}
          }
        }
      ]
    },
    "LivePointer": {
      "type": "string",
      "description": "A JSON Pointer (RFC 6901) into a page.",
      "maxLength": 1024
    },
    "LivePresence": {
      "type": "object",
      "description": "RFC-0058 §1: one presence entry, one per actor per node. Ephemeral: never stored in D1, snapshots or archives.",
      "additionalProperties": false,
      "required": [
        "actor",
        "at",
        "activity",
        "since"
      ],
      "properties": {
        "actor": {
          "$ref": "#/$defs/LiveActor"
        },
        "at": {
          "$ref": "#/$defs/LiveLocator"
        },
        "activity": {
          "$ref": "#/$defs/LiveActivity"
        },
        "step": {
          "type": "string",
          "description": "For agents, filled by the server from the tool being called (\"edit_body · 3 ops\"); never agent-written prose.",
          "maxLength": 140,
          "pattern": "^[^\\x00-\\x1F\\x7F\\u202A-\\u202E\\u2066-\\u2069]*$"
        },
        "since": {
          "$ref": "#/$defs/Timestamp"
        }
      }
    },
    "LivePresenceKey": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "actorId",
        "node"
      ],
      "properties": {
        "actorId": {
          "$ref": "#/$defs/Id"
        },
        "node": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "kind",
            "id"
          ],
          "properties": {
            "kind": {
              "$ref": "#/$defs/LiveNodeKind"
            },
            "id": {
              "$ref": "#/$defs/Id"
            }
          }
        }
      }
    },
    "LiveRunId": {
      "type": "string",
      "description": "RFC-0058 §6b.1: an agent run (a session run from `open_run`, or an automation's run).",
      "pattern": "^run_[A-Za-z0-9]{6,32}$"
    },
    "LiveSeq": {
      "type": "integer",
      "description": "The room's frame sequence number, increasing per room.",
      "minimum": 0
    },
    "LiveValueHash": {
      "type": "string",
      "description": "RFC-0058 §4, §5: SHA-256 (lower-case hex) of a field value's canonical JSON (`canonicalJson`, absent as `null`).",
      "pattern": "^[0-9a-f]{64}$"
    },
    "LiveVersion": {
      "type": "integer",
      "description": "The room's document version (RFC-0058 §4): the op-log `seq` of the commit that made the room's current draft. It only grows, but it is sparse (other ops, such as field sets, take seqs too), so it is not a count of steps: clients compare versions and never count from them.",
      "minimum": 0
    },
    "LiveViewport": {
      "type": "object",
      "description": "RFC-0058 §8: the top-level blocks of a body a person can see, from the first (`from`) to the last (`to`), by block id. Ids, not indexes: a presence frame carries no version, and an index shifts when someone inserts or removes a block above it while an id stays on its block. A block typed since the last checkpoint has no id yet, so the client names the nearest block with one outside the visible part: the range only grows, and a viewer may get a few carets more, never fewer. A client with no block ids in view leaves it out, and gets every caret.",
      "additionalProperties": false,
      "required": [
        "from",
        "to"
      ],
      "properties": {
        "from": {
          "$ref": "#/$defs/LiveBlockId"
        },
        "to": {
          "$ref": "#/$defs/LiveBlockId"
        }
      }
    },
    "LiveWelcomeBody": {
      "type": "object",
      "description": "RFC-0058 §4, §9: a body room's body in `welcome`, at `version`. `doc` comes on a first join, and on a rejoin whose `bodyVersion` the room's log no longer covers: the client loads it and rebases what it has not had confirmed. Without `doc`, the steps since the client's `bodyVersion` follow as `bodySteps`.",
      "additionalProperties": false,
      "required": [
        "version"
      ],
      "properties": {
        "version": {
          "$ref": "#/$defs/LiveBodyVersion"
        },
        "doc": {
          "$ref": "#/$defs/LiveBodyDoc"
        }
      }
    },
    "LiveWorkItem": {
      "type": "object",
      "description": "RFC-0058 §6a.5: a planned piece of work on a node, posted by an orchestrator (`plan_work`). Not a lease: taking it opens an ordinary claim (`claimId`, set while `active`). A released claim marks it `done`; an expired one puts it back to `planned`.",
      "additionalProperties": false,
      "required": [
        "id",
        "scope",
        "intent",
        "state",
        "createdBy",
        "order"
      ],
      "properties": {
        "id": {
          "$ref": "#/$defs/LiveWorkItemId"
        },
        "parentId": {
          "$ref": "#/$defs/LiveWorkItemId"
        },
        "scope": {
          "type": "array",
          "minItems": 1,
          "maxItems": 50,
          "items": {
            "$ref": "#/$defs/LiveLocator"
          }
        },
        "intent": {
          "$ref": "#/$defs/LiveIntent"
        },
        "state": {
          "type": "string",
          "enum": [
            "planned",
            "active",
            "done",
            "abandoned"
          ]
        },
        "claimId": {
          "$ref": "#/$defs/LiveClaimId",
          "description": "The claim working on it, while `active`."
        },
        "createdBy": {
          "$ref": "#/$defs/LiveActor"
        },
        "order": {
          "type": "integer",
          "minimum": 0
        }
      }
    },
    "LiveWorkItemId": {
      "type": "string",
      "description": "RFC-0058 §1: a work item's id.",
      "pattern": "^wki_[0-9A-Za-z]{8,24}$"
    },
    "LiveWriteVia": {
      "type": "string",
      "description": "RFC-0058 §5: the channel of a write that did not go through the room, from the store's writer (`BodyBlock.via`'s values; never `live`, which is the room's own).",
      "enum": [
        "studio",
        "mcp",
        "api",
        "import",
        "ai-command",
        "proposal"
      ]
    },
    "Locale": {
      "type": "string",
      "description": "BCP 47 language tag, e.g. en, tr, en-US.",
      "pattern": "^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$"
    },
    "Revision": {
      "type": "integer",
      "description": "Monotonic per-node revision used for optimistic locking (compare-and-swap on write).",
      "minimum": 0
    },
    "SchemaVersion": {
      "type": "integer",
      "description": "Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.",
      "enum": [
        1
      ]
    },
    "Timestamp": {
      "type": "string",
      "description": "RFC 3339 / ISO 8601 instant in UTC.",
      "format": "date-time"
    }
  }
} as const;

export const schemas = {
  "project": ProjectSchema,
  "site": SiteSchema,
  "page": PageSchema,
  "section": SectionSchema,
  "content-entry": ContentEntrySchema,
  "snapshot": SnapshotSchema,
  "skill-manifest": SkillManifestSchema,
  "taxonomy": TaxonomySchema,
  "term": TermSchema,
  "redirect": RedirectSchema,
  "asset": AssetSchema,
  "menu": MenuSchema,
  "analytics-event": AnalyticsEventSchema,
  "analytics-beacon": AnalyticsBeaconSchema,
  "comment": CommentSchema,
  "comment-submission": CommentSubmissionSchema,
  "release": ReleaseSchema,
  "automation": AutomationSchema,
  "schedule-run": ScheduleRunSchema,
  "glossary": GlossarySchema,
  "release-manifest": ReleaseManifestSchema,
  "release-statement": ReleaseStatementSchema,
  "release-keys": ReleaseKeysSchema,
  "release-yank-list": ReleaseYankListSchema,
  "ownership-manifest": OwnershipManifestSchema,
  "catalog-manifest": CatalogManifestSchema,
  "form-submission": FormSubmissionSchema,
  "live-frame": LiveFrameSchema,
} as const;
