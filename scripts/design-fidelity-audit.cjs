/** Static inventory is a regression guard, NOT visual acceptance of all routes. */
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  postcss = require("postcss");
const root = path.resolve(__dirname, "..");
function walk(dir) {
  return fs
    .readdirSync(path.join(root, dir), { withFileTypes: true })
    .flatMap((entry) => {
      const name = `${dir}/${entry.name}`;
      return entry.isDirectory()
        ? walk(name)
        : /\.(css|tsx)$/.test(name)
          ? [name]
          : [];
    });
}
const files = [...walk("app"), ...walk("components")];
const visual =
  /^(?:font(?:-.+)?|color|background(?:-.+)?|border(?:-.+)?|box-shadow|opacity|padding(?:-.+)?|height|min-height)$/;
const operational = (file) =>
  file.startsWith("components/threadflo/") && !file.endsWith("visual-lab.css");
const inventory = {
  cssFiles: 0,
  tsxFiles: 0,
  colours: {},
  fonts: [],
  important: [],
  actionRules: [],
  variants: {},
  legacyFontFailures: [],
  titleTokenFailures: [],
  actionOwnerFailures: [],
  supersededFailures: [],
  componentUses: {},
  nativeActions: [],
  inlineVisuals: [],
  spacing: {},
};
for (const file of files) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  if (file.endsWith(".css")) {
    inventory.cssFiles++;
    postcss.parse(source, { from: file }).walkRules((rule) => {
      rule.walkDecls((decl) => {
        if (/^(?:gap|margin(?:-.+)?|padding(?:-.+)?)$/.test(decl.prop)) {
          (inventory.spacing[decl.value] ||= []).push(
            `${file}:${decl.source.start.line}`,
          );
        }
        for (const colour of decl.value.match(
          /#[\da-f]{3,8}\b|rgba?\([^)]*\)/gi,
        ) || []) {
          (inventory.colours[colour.toLowerCase()] ||= []).push(
            `${file}:${decl.source.start.line}`,
          );
        }
        if (decl.prop === "font" || decl.prop === "font-family") {
          const row = {
            file,
            selector: rule.selector,
            value: decl.value,
            line: decl.source.start.line,
          };
          inventory.fonts.push(row);
          if (
            operational(file) &&
            /\b(?:Inter|Georgia|Times New Roman)\b/i.test(decl.value)
          )
            inventory.legacyFontFailures.push(row);
          // V3: module/task titles come only from --tf-type-module / --tf-type-task in app/globals.css.
          if (
            operational(file) &&
            /\b(?:600 (?:18px\/28px|22px\/(?:39|30)px|24px\/33px)|400 28px\/1\.15) var\(--(?:tf-font|font-display)\)/.test(decl.value) &&
            /\bh1\b|title|task-header|home-header/.test(rule.selector)
          )
            inventory.titleTokenFailures.push(row);
        }
        if (decl.important)
          inventory.important.push({
            file,
            selector: rule.selector,
            property: decl.prop,
            line: decl.source.start.line,
          });
        if (
          /\.tf-(?:button|primary)(?![\w-])/.test(rule.selector) &&
          !/\.(?:tf-photo|tf-home-action)|\b(?:svg|img)\b/.test(rule.selector)
        ) {
          const row = {
            file,
            selector: rule.selector,
            property: decl.prop,
            line: decl.source.start.line,
          };
          inventory.actionRules.push(row);
          if (
            file !== "components/threadflo/approved.css" &&
            visual.test(decl.prop)
          )
            inventory.actionOwnerFailures.push(row);
        }
      });
    });
  } else {
    inventory.tsxFiles++;
    for (const match of source.matchAll(/<([A-Z][A-Za-z0-9.]*)\b/g)) {
      inventory.componentUses[match[1]] =
        (inventory.componentUses[match[1]] || 0) + 1;
    }
    for (const match of source.matchAll(/<button\b[^>]*>/gs)) {
      inventory.nativeActions.push({
        file,
        line: source.slice(0, match.index).split("\n").length,
        className:
          match[0].match(/className="([^"]+)"/)?.[1] || "dynamic/unclassified",
      });
    }
    for (const match of source.matchAll(
      /style=\{\{[^}]*\b(?:fontFamily|background|color|borderRadius)\s*:[^}]*\}\}/gs,
    )) {
      inventory.inlineVisuals.push({
        file,
        line: source.slice(0, match.index).split("\n").length,
        value: match[0],
      });
    }
    for (const match of source.matchAll(
      /<(?:Button|ActionLink)\b[^>]*\bvariant="([^"]+)"/g,
    )) {
      (inventory.variants[match[1]] ||= []).push(file);
    }
  }
  if (
    operational(file) &&
    /final-filter-popover|anchorRef|useLayoutEffect.*anchor/.test(source)
  )
    inventory.supersededFailures.push(file);
}
const allowed = ["primary", "secondary", "contextual", "danger", "navigation"];
const variantFailures = Object.keys(inventory.variants).filter(
  (v) => !allowed.includes(v),
);
if (process.env.DESIGN_AUDIT_OUT)
  fs.writeFileSync(
    process.env.DESIGN_AUDIT_OUT,
    JSON.stringify(inventory, null, 2),
  );
console.log(
  JSON.stringify(
    {
      cssFiles: inventory.cssFiles,
      tsxFiles: inventory.tsxFiles,
      literalColours: Object.keys(inventory.colours).length,
      fontDeclarations: inventory.fonts.length,
      importantDeclarations: inventory.important.length,
      actionRules: inventory.actionRules.length,
      nativeButtonsToReview: inventory.nativeActions.length,
      inlineVisualsToReview: inventory.inlineVisuals.length,
      spacingValues: Object.keys(inventory.spacing).length,
      actionOwnerFailures: inventory.actionOwnerFailures,
      legacyFontFailures: inventory.legacyFontFailures,
      titleTokenFailures: inventory.titleTokenFailures,
      supersededFailures: inventory.supersededFailures,
      variantFailures,
    },
    null,
    2,
  ),
);
assert.deepEqual(
  inventory.actionOwnerFailures,
  [],
  "Action appearance has one stylesheet owner",
);
assert.deepEqual(
  inventory.legacyFontFailures,
  [],
  "Operational typography uses Manrope tokens",
);
assert.deepEqual(
  inventory.titleTokenFailures,
  [],
  "Module and task titles use V3 type tokens",
);
assert.deepEqual(
  inventory.supersededFailures,
  [],
  "Superseded anchored filter implementation stays removed",
);
assert.deepEqual(variantFailures, [], "Every action role is registered");
