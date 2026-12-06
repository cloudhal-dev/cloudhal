/** Data primitives (RFC-0022 §3–§4): Chart, drawn as SVG on the server, and Table. */
import { label, schema } from "../props.ts";
import { definePrimitive } from "../spec.ts";

// RFC-0022 §3: a chart drawn as SVG on the server, with its numbers as a table.
export const CHART = definePrimitive({
  name: "Chart",
  title: { en: "Chart", tr: "Grafik" },
  description: {
    en: "Bar, line, area or donut chart of rows in the surface's data: data {path} to a list of objects, x the category field, series the number fields.",
    tr: "Yüzey verisindeki satırların çubuk, çizgi, alan veya halka grafiği.",
  },
  category: "content",
  props: schema(
    {
      kind: {
        type: "string",
        enum: ["bar", "line", "area", "donut"],
        description: {
          en: "bar (the default) compares categories, line or area shows change over time, donut parts of a whole (one series).",
          tr: "bar (varsayılan) kategorileri karşılaştırır, line ve area zamanla değişimi, donut bütünün parçalarını gösterir (tek seri).",
        },
      },
      title: {
        ...label(120),
        description: {
          en: "The chart's heading and its drawing's accessible name; say what is measured (e.g. Readers per month).",
          tr: "Grafiğin başlığı ve çiziminin erişilebilir adı; neyin ölçüldüğünü söyleyin (ör. Aylık okur sayısı).",
        },
      },
      data: {
        type: "array",
        items: { type: "string" },
        maxItems: 50,
        description: {
          en: "Bind it ({path}) to a list of objects in the surface's data, one per category (at most 50).",
          tr: "Yüzey verisindeki nesne listesine {path} ile bağlayın; her kategori için bir nesne (en çok 50).",
        },
      },
      x: {
        type: "string",
        minLength: 1,
        maxLength: 60,
        description: {
          en: "The field of each row that names its category, shown along the axis (e.g. month).",
          tr: "Her satırda kategoriyi adlandıran alan; eksen boyunca görünür (ör. month).",
        },
      },
      series: {
        type: "array",
        minItems: 1,
        maxItems: 6,
        description: {
          en: "1–6 number fields to draw, each with a label for the legend and the data table; donut uses only the first.",
          tr: "Çizilecek 1–6 sayı alanı, her biri gösterge ve veri tablosu için bir label ile; donut yalnızca ilkini kullanır.",
        },
        items: {
          type: "object",
          additionalProperties: false,
          required: ["field"],
          properties: {
            field: { type: "string", minLength: 1, maxLength: 60 },
            label: { type: "string", maxLength: 60 },
          },
        },
      },
      unit: {
        type: "string",
        maxLength: 20,
        description: {
          en: "A short unit shown after each value in tooltips, a donut's total and the data table, not on the axis (e.g. kg, %).",
          tr: "İpuçlarında, halkanın toplamında ve veri tablosunda her değerin ardında görünen kısa birim; eksende değil (ör. kg, %).",
        },
      },
      stacked: {
        type: "boolean",
        description: {
          en: "Stacks bar or area series on one another to show their total; a line chart ignores it.",
          tr: "Çubuk veya alan serilerini toplamlarını göstermek için üst üste dizer; çizgi grafik yok sayar.",
        },
      },
      height: {
        type: "string",
        enum: ["s", "m", "l"],
        description: {
          en: "The drawing's height: s is short, m (the default) medium, l tall; it scales with the width.",
          tr: "Çizimin yüksekliği: s kısa, m (varsayılan) orta, l uzun; genişlikle birlikte ölçeklenir.",
        },
      },
      caption: {
        type: "string",
        maxLength: 300,
        description: {
          en: "A note under the chart, such as where the numbers come from.",
          tr: "Grafiğin altında bir not; örneğin sayıların kaynağı.",
        },
      },
    },
    ["title", "data", "x", "series"],
  ),
  children: "none",
  example: {
    props: {
      kind: "bar",
      title: "Readers per month",
      data: { path: "/months" },
      x: "month",
      series: [{ field: "readers", label: "Readers" }],
    },
  },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "show",
    needs: [
      "show numbers as a bar, line, area or donut chart",
      "show change over time or parts of a whole",
    ],
    not: "exact values the reader looks up → Table; one headline number → Stat",
    suggestFor: ["Graph", "BarChart", "LineChart", "PieChart"],
    cues: ["chart", "graph", "trend", "growth", "statistics", "percentage"],
  },
  docs: {
    summary:
      "A bar, line, area or donut chart drawn as SVG on the server from rows in the surface's data, with its numbers in a table the reader can open.",
    tier: "extended",
    topics: ["bindings"],
    dont: [
      "Don't draw a chart for one or two numbers → Stat",
      "Don't use donut for more than six parts or more than one series",
      "Don't draw a chart from made-up numbers",
    ],
    a11y: "A figure whose figcaption is the title; the SVG is role img named by the title, every bar, point or slice has a title with its value, and a details element holds the same numbers as a table with row and column headers.",
    noJs: "Everything shows: the chart and its data table are drawn on the server; a live surface redraws it when its data changes only where scripts run.",
  },
  slot: "chart",
  parts: {
    root: { tag: "figure", legacyClass: "ch-chart" },
    title: { tag: "figcaption", legacyClass: "ch-chart__title" },
    body: { tag: "div", legacyClass: "ch-chart__body" },
    legend: { tag: "ul", legacyClass: "ch-chart__legend" },
    swatch: { tag: "span", legacyClass: "ch-chart__swatch" },
    svg: { tag: "svg", role: "img", legacyClass: "ch-chart__svg" },
    grid: { tag: "line", legacyClass: "ch-chart__grid" },
    tick: { tag: "text", legacyClass: "ch-chart__tick" },
    total: { tag: "text", legacyClass: "ch-chart__total" },
    empty: { tag: "p", legacyClass: "ch-chart__empty" },
    // The numbers as a table, closed until the reader opens it.
    data: { tag: "details", legacyClass: "ch-chart__data", native: ["open"] },
    caption: { tag: "p", legacyClass: "ch-chart__caption" },
  },
});

// RFC-0022 §4: a real table; rows stack into cards on small screens.
export const TABLE = definePrimitive({
  name: "Table",
  title: { en: "Table", tr: "Tablo" },
  description: {
    en: "Rows of the surface's data as a table: rows {path} to a list of objects, columns the fields to show. On phones each row becomes a card; hideOnPhone keeps a column out of it.",
    tr: "Yüzey verisindeki satırlar tablo olarak; telefonda her satır bir karta dönüşür, hideOnPhone bir sütunu karttan çıkarır.",
  },
  category: "content",
  props: schema(
    {
      caption: {
        ...label(160),
        description: {
          en: "The table's name, shown above it and read by screen readers (e.g. Plans compared).",
          tr: "Tablonun adı; üstünde görünür, ekran okuyucular okur (ör. Planların karşılaştırması).",
        },
      },
      rows: {
        type: "array",
        items: { type: "string" },
        maxItems: 50,
        description: {
          en: "Bind it ({path}) to a list of objects in the surface's data, one per row (at most 50).",
          tr: "Yüzey verisindeki nesne listesine {path} ile bağlayın; her satır için bir nesne (en çok 50).",
        },
      },
      columns: {
        type: "array",
        minItems: 1,
        maxItems: 8,
        description: {
          en: "1–8 columns in order: field and label, then align, format (number, currency, percent, date), digits, hideOnPhone and sortable (a header button readers sort by).",
          tr: "Sırayla 1–8 sütun: field ve label, ardından align, format (number, currency, percent, date), digits, hideOnPhone ve sortable (okurların sıraladığı başlık düğmesi).",
        },
        items: {
          type: "object",
          additionalProperties: false,
          required: ["field", "label"],
          properties: {
            field: { type: "string", minLength: 1, maxLength: 60 },
            label: { type: "string", minLength: 1, maxLength: 60 },
            align: { type: "string", enum: ["start", "end"] },
            format: { type: "string", enum: ["text", "number", "currency", "percent", "date"] },
            currency: { type: "string", pattern: "^[A-Z]{3}$" },
            digits: { type: "integer", minimum: 0, maximum: 6 },
            // Left out of the phone card (the first column always shows: it names the row).
            hideOnPhone: { type: "boolean" },
            // Catalog 1.2 (RFC-0055 §10): the reader may sort by it (table.1.js's header button).
            sortable: { type: "boolean" },
          },
        },
      },
      highlight: {
        type: "object",
        additionalProperties: false,
        required: ["field", "equals"],
        properties: {
          field: { type: "string", minLength: 1, maxLength: 60 },
          equals: { type: "string", maxLength: 120 },
        },
        description: {
          en: "Tints the rows whose field equals this value (e.g. the recommended plan); visual only, so say why in the table.",
          tr: "field'ı bu değere eşit satırları renklendirir (ör. önerilen plan); yalnızca görseldir, nedenini tabloda söyleyin.",
        },
      },
      striped: {
        type: "boolean",
        description: {
          en: "Shades every other row, which helps reading across wide tables.",
          tr: "Satırları birer atlayarak gölgeler; geniş tablolarda satırı izlemeyi kolaylaştırır.",
        },
      },
      // Catalog 1.2 (RFC-0055 §10): the server's order, final without JavaScript.
      sort: {
        type: "object",
        additionalProperties: false,
        required: ["field", "order"],
        properties: {
          field: { type: "string", minLength: 1, maxLength: 60 },
          order: { type: "string", enum: ["ascending", "descending"] },
        },
        description: {
          en: "The rows' order as drawn: field names a column, order ascending or descending (numbers, money, percentages and dates by value, text in the page's language). Columns with sortable: true let readers re-sort.",
          tr: "Satırların çizildiği sıra: field bir sütunu adlandırır, order ascending ya da descending (sayılar, tutarlar, yüzdeler ve tarihler değerine göre, metin sayfanın diline göre). sortable: true olan sütunları okurlar yeniden sıralayabilir.",
        },
      },
    },
    ["caption", "rows", "columns"],
  ),
  children: "none",
  example: {
    props: {
      caption: "Plans compared",
      rows: { path: "/plans" },
      columns: [
        { field: "name", label: "Plan" },
        { field: "price", label: "Price", align: "end", format: "currency", currency: "USD" },
      ],
      highlight: { field: "name", equals: "Pro" },
    },
  },
  since: "1.0",
  stability: "stable",
  intent: {
    job: "compare",
    needs: [
      "compare items side by side in rows and columns",
      "list plans, prices or specs with exact values",
    ],
    not: "a trend or share at a glance → Chart; a few items with pictures → Grid of Cards",
    suggestFor: ["DataTable", "DataGrid", "ComparisonTable"],
    cues: ["table", "compare", "comparison", "pricing", "specs", "columns"],
  },
  docs: {
    summary:
      "A real table of rows from the surface's data with formatted columns; on phones each row becomes a card.",
    tier: "extended",
    topics: ["bindings"],
    dont: [
      "Don't fake a table with Markdown or a Grid of Text",
      "Don't show more than four columns on phones; give the skippable ones hideOnPhone",
    ],
    a11y: "A native table: caption is its caption element and every column has a header (th scope col). highlight and striped are visual only. On phones the header row is visually hidden and each cell shows its column's label. A sorted column's header has aria-sort; a sortable one's text is a button, and a status line says how the rows are sorted after each press.",
    noJs: "Everything shows: the table is drawn on the server, in sort's order; the sort buttons need JavaScript.",
  },
  slot: "table",
  // RFC-0055 §10: what table.1.js announces after a reader sorts ({column} is the header's text).
  strings: ["tableSortedAscending", "tableSortedDescending"],
  parts: {
    // The scroll wrapper; the table itself is the `table` part.
    root: { tag: "div", legacyClass: "ch-table-wrap" },
    table: { tag: "table", legacyClass: "ch-table" },
    // Catalog 1.2: a sortable header's button, drawn by table.1.js around the header's text (with
    // JavaScript off there is nothing to press and the server's order is final).
    sort: { tag: "button" },
    // Catalog 1.2: visually hidden, where table.1.js says how the rows are now sorted. Drawn,
    // empty, only for a table with a sortable column.
    status: { tag: "span", role: "status" },
  },
});
