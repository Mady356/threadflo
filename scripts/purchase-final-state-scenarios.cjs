/** Additional real-route states. All API data here is explicitly fictional. */
const { expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const { writeFileSync, readFileSync } = require("node:fs");
const observations = [];
async function capture(page, out, node, checks) {
  assert.ok(checks.length, "Each state has explicit interaction checks");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, node + " has no document overflow");
  if (["2387:1764", "2389:6913"].includes(node)) writeFileSync(`${out}/layout-${node.replace(":", "-")}.json`, JSON.stringify(await page.evaluate(() => ({ rows: [...document.querySelectorAll(".purchase-review-search,.purchase-review-content,.purchase-source-card,.pe-workspace,.pe-page,.purchase-review-attention")].map(element => ({ class: element.className, bounds: element.getBoundingClientRect().toJSON(), scrollTop: element.scrollTop, height: element.clientHeight, contentHeight: element.scrollHeight, css: { display: getComputedStyle(element).display, flex: getComputedStyle(element).flex, position: getComputedStyle(element).position } })), scroll: { x: scrollX, y: scrollY }, focus: document.activeElement?.outerHTML.slice(0,300) })), null, 2));
  await page.screenshot({ path: `${out}/node-${node.replace(":", "-")}-390.png` });
  observations.push({ node, route: page.url(), checks, at: new Date().toISOString(), boundary: "Actual local operational UI; fictional substituted API responses; physical devices/providers not accepted." });
  writeFileSync(out + "/final-state-actions.json", JSON.stringify(observations, null, 2));
}
exports.returnDraftStates = async ({ page, out, plan, main, showroom }) => {
  const card = name => page.getByRole("article", {name, exact:true});
  async function add(index) { await page.getByRole("button",{name:"+ Add items",exact:true}).click(); await page.getByRole("button", { name: "+ Add", exact: true }).nth(index).click(); }
  await page.getByRole("button", { name: "Return reason", exact: true }).click();
  const reasons = page.getByRole("dialog", { name: "Return reason", exact: true });
  await expect(reasons.getByRole("button", { name: "Incorrect goods", exact: true })).toBeVisible();
  await expect(reasons.getByRole("button", { name: "Damaged goods", exact: true })).toBeVisible();
  const reasonField = page.getByRole("button", {name:"Return reason",exact:true});
  const custom = reasons.getByRole("button",{name:"Other reason",exact:true});
  await expect(custom).toBeVisible();
  await capture(page,out,"2389:7103",["Incorrect goods, Damaged goods, Other reason and Cancel are available."]);
  await reasons.screenshot({path:out+"/return-reason-sheet.png"});
  await custom.click();
  await expect(reasons.getByRole("button",{name:"Use reason"})).toBeDisabled();
  await reasons.getByLabel("Reason",{exact:true}).fill("Order cancelled");
  await reasons.getByLabel("Reason",{exact:true}).blur();
  await reasons.screenshot({path:out+"/return-custom-reason-sheet.png"});
  await reasons.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(reasonField).toContainText("Incorrect goods");
  for (const value of ["Damaged goods", "Short length", "Sent more than ordered", "Other", "Order cancelled", "Incorrect goods"]) {
    await reasonField.click();
    if (["Incorrect goods", "Damaged goods"].includes(value)) {
      await reasons.getByRole("button",{name:value,exact:true}).click();
    } else {
      await custom.click();
      const input=reasons.getByLabel("Reason",{exact:true});
      if (value !== "Order cancelled") await expect(reasons.locator("datalist").locator(`option[value="${value}"]`).first()).toHaveCount(1);
      await input.fill(value);
      await reasons.getByRole("button",{name:"Use reason"}).click();
    }
    await expect(reasons).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Return reason", exact: true })).toContainText(value);
    await expect.poll(() => page.evaluate(value => Object.entries(sessionStorage).filter(([key]) => key.startsWith("threadflo:purchase-return:")).some(([, raw]) => { try { return JSON.parse(raw).reason === value; } catch { return false; } }), value)).toBe(true);
  }
  await page.getByRole("button", { name: "Scan invoice item", exact: true }).click();
  const scanner = page.getByRole("dialog", { name: "Scan return item", exact: true });
  await expect(scanner.getByRole("button", { name: "Use matched item", exact: true })).toBeDisabled();
  await capture(page, out, "2387:9992", ["The focused scanner identifies the selected original Purchase.", "Use matched item remains disabled before an authorised unique match; physical decoding is not accepted by this test."]);
  await scanner.getByText("Enter a barcode manually", { exact: true }).click();
  await scanner.getByLabel("Return item barcode", { exact: true }).fill("NOT-ELIGIBLE");
  await scanner.getByRole("button", { name: "Find item", exact: true }).click();
  await expect(scanner.getByRole("status")).toContainText("not currently returnable");
  await expect(scanner.getByRole("button", { name: "Use matched item", exact: true })).toBeDisabled();
  await scanner.getByLabel("Return item barcode", { exact: true }).fill("VALID-FIXTURE-BARCODE");
  await scanner.getByRole("button", { name: "Find item", exact: true }).click();
  await expect(scanner.getByRole("button", { name: "Use matched item", exact: true })).toBeEnabled();
  await expect(page.getByLabel("Return Cotton kurta Navy M", { exact: true })).toHaveCount(0);
  await scanner.getByRole("button", { name: "Use matched item", exact: true }).click();
  await expect(scanner).toHaveCount(0);
  await expect(page.getByLabel("Return Cotton kurta Navy M", { exact: true })).toHaveValue("1");
  await page.locator(".purchase-receipt-card").getByRole("button", { name: "Remove", exact: true }).click();
  async function back() { await page.locator(".purchase-return-workspace > .tf-task-header .tf-back").click(); await page.getByRole("heading", { name: "Return goods", exact: true }).waitFor(); }
  async function note(name, node) {
    await card(name).getByRole("button", { name: /^(\+ Add note|Edit note)$/ }).click();
    const sheet = page.getByRole("dialog", { name: "Item note", exact: true });
    await expect(sheet.getByLabel("Return item note")).toBeEditable();
    await sheet.getByLabel("Return item note").fill("Packaging torn");
    await sheet.getByLabel("Return item note").blur();
    await sheet.screenshot({path:out+"/note-sheet-"+node.replace(":","-")+".png"});
    await capture(page, out, node, ["The note sheet retains the exact selected item/location context.", "The staged note is editable; Cancel returns without saving."]);
    await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await card(name).getByRole("button",{name:"+ Add note",exact:true}).click();
    await sheet.getByLabel("Return item note").fill("Packaging torn");
    await sheet.getByRole("button",{name:"Save note",exact:true}).click();
    await expect(card(name).getByText("Packaging torn",{exact:true})).toBeVisible();
    await page.screenshot({path:out+"/note-saved-"+node.replace(":","-")+".png"});
    await card(name).getByRole("button",{name:"Edit note",exact:true}).click();
    await sheet.getByLabel("Return item note").fill("");
    await sheet.getByRole("button",{name:"Save note",exact:true}).click();
  }
  await add(0);
  await expect(page.getByLabel("Return Cotton kurta Navy M",{exact:true})).toHaveValue("1");
  await note("Cotton kurta","2879:19750");
  await page.getByLabel("Return Cotton kurta Navy M", { exact: true }).fill("2");
  await note("Cotton kurta","2873:92437");
  await page.getByRole("button", { name: "Review return", exact: true }).click();
  await expect(page.getByRole("button", { name: "Confirm return", exact: true })).toBeEnabled();
  await capture(page, out, "2387:9714", ["One selected Cotton item reviews exactly two eligible pieces.", "Review has an explicit confirmation; Back retains selection without posting."]);
  await back();
  await card("Cotton kurta").getByRole("button", { name: "Add location", exact: true }).click();
  await page.getByLabel("Cotton kurta return allocation 1", { exact: true }).fill("1");
  await page.getByLabel("Cotton kurta return allocation 2", { exact: true }).fill("1");
  await expect(page.getByRole("button", { name: "Review return", exact: true })).toBeEnabled();
  await capture(page, out, "2387:9302", ["Two explicit eligible source locations allocate one piece each.", "Review is enabled only when allocations equal the selected return quantity."]);
  await note("Cotton kurta", "2387:9545");
  await page.getByRole("button", { name: "Review return", exact: true }).click();
  await expect(page.locator(".purchase-return-content")).toContainText("Showroom");
  await capture(page, out, "2387:9738", ["The return review retains Main Godown and Showroom allocations.", "Review does not submit a return transaction."]);
  await back();
  await card("Cotton kurta").getByRole("button", { name: "Remove", exact: true }).click();
  await add(1);
  await expect(page.getByLabel("Return Kids shirt White 6Y", { exact: true })).toHaveValue("1");
  await capture(page, out, "2387:9373", ["Selecting Kids shirt adds only that eligible source item.", "Cotton remains unselected and total quantity is one."]);
  await note("Kids shirt", "2387:9486");
  await page.getByRole("button", { name: "Review return", exact: true }).click();
  await expect(page.getByRole("button", { name: "Confirm return", exact: true })).toBeEnabled();
  await capture(page, out, "2387:9786", ["Review contains exactly one Kids shirt piece.", "Back returns to the retained Kids-only selection."]);
  await back();
  await add(0);
  await page.getByLabel("Return Cotton kurta Navy M", { exact: true }).fill("2");
  await note("Cotton kurta", "2387:9604");
  await note("Kids shirt", "2387:9659");
  for (const name of ["Cotton kurta", "Kids shirt"]) await card(name).getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("button", { name: "Review return", exact: true })).toBeDisabled();
  await expect(page.getByRole("button",{name:"+ Add items",exact:true})).toBeEnabled();
  assert.equal(await page.getByRole("button", { name: "+ Add", exact: true }).count(), 0);
};

// User-approved decisions A/B, verified on the operational route. API values
// remain fictional; this does not certify an OCR result or a recorded Purchase.
exports.approvedDecisionStates = async ({ page, out, base, document, entity, supplier, main, retainedDrafts }) => {
  const checks = [];
  async function open(header) {
    const doc = structuredClone(document);
    doc.id = randomUUID(); delete doc.recordId; delete doc.sourceTotal; delete doc.sourceUrl;
    doc.confirmed = false; doc.source = "manual"; doc.lines = [];
    doc.h = { ...doc.h, purchase_manual_entry: true, purchase_stage: "draft", godown: main, party: "", supplier_name: "", bill_no: "", date: "", ...header };
    const key = `threadflo:draft:v1:bg-main:u-owner:${entity}:pe:${doc.id}`;
    retainedDrafts.set(key, { savedAt: Date.now(), doc });
    await page.evaluate(({ key, doc }) => localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), doc })), { key, doc });
    await page.goto(base + "/purchase/purchase-entry?draft=" + doc.id);
    await page.getByRole("heading", { name: "Purchase details", exact: true }).waitFor();
  }
  for (let mask = 0; mask < 8; mask++) {
    await open({ bill_no: mask & 1 ? "APPROVED-QA" : "", date: mask & 2 ? "2026-11-24" : "", party: mask & 4 ? supplier : "", supplier_name: mask & 4 ? "Example Textiles · QA fixture" : "" });
    const action = page.getByRole("button", { name: "Add invoice item", exact: true });
    if (mask === 7) await expect(action).toBeEnabled(); else await expect(action).toBeDisabled();
    await expect(page.getByText("Draft", { exact: true })).toHaveCount(0);
    if (mask === 0) await capture(page, out, "2387:5612", ["Blank invoice, date and supplier keep Add invoice item disabled under approved decision B.", "D05 removes the obsolete Draft label; Save draft remains available."]);
    if (mask === 4) await capture(page, out, "2387:6054", ["A selected canonical supplier does not bypass required invoice number and date.", "The approved guard stays disabled and the Draft label is absent."]);
    checks.push({ invoice: Boolean(mask & 1), date: Boolean(mask & 2), supplier: Boolean(mask & 4), enabled: mask === 7 });
  }
  for (const header of [
    { bill_no: "   ", date: "2026-11-24", party: supplier, supplier_name: "Example Textiles · QA fixture" },
    { bill_no: "APPROVED-QA", date: "2026-11-24", party: "", supplier_name: "   " },
  ]) {
    await open(header);
    await expect(page.getByRole("button", { name: "Add invoice item", exact: true })).toBeDisabled();
  }
  await open({ bill_no: "APPROVED-QA", date: "2026-11-24", party: supplier, supplier_name: "Example Textiles · QA fixture", godown: "" });
  await expect(page.getByRole("button", { name: "Receiving location", exact: true })).toContainText("Main Godown");
  await expect(page.getByRole("button", { name: "Add invoice item", exact: true })).toBeEnabled();
  writeFileSync(out + "/approved-required-fields.json", JSON.stringify({ result: "PASS", combinations: checks, whitespaceRefused: true, existingBranchDefaultLocationResolved: true }, null, 2));
};

exports.entryAndReceivingStates = async ({ page, out, base, document, manual, entity, supplier, main, showroom, retainedDrafts, setSupplierSlice }) => {
  async function openDraft(input) {
    const doc = structuredClone(input);
    doc.id = randomUUID(); delete doc.recordId; doc.confirmed = false;
    doc.h.purchase_stage = "draft";
    const key = `threadflo:draft:v1:bg-main:u-owner:${entity}:pe:${doc.id}`;
    retainedDrafts.set(key, { savedAt: Date.now(), doc });
    await page.evaluate(({ key, doc }) => localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), doc })), { key, doc });
    await page.goto(base + "/purchase/purchase-entry?draft=" + doc.id);
    await page.getByRole("heading", { name: doc.lines.length ? "Review purchase" : "Purchase details", exact: true }).waitFor();
    return { doc, key };
  }
  async function stored(key) { return page.evaluate(key => JSON.parse(localStorage.getItem(key)).doc, key); }
  const savedProduct = randomUUID(), otherSupplier = randomUUID(), otherProduct = randomUUID();
  const savedLine = { ...structuredClone(document.lines[0]), pid: savedProduct, selectedProductId: savedProduct, supplierCode: "CK-18", code: "Fixture/CK18", purchaseNewItem: false, purchaseMatch: "exact", needsSetup: false };
  setSupplierSlice({ supplierId: supplier, products: [
    { id: savedProduct, title: "Cotton kurta · Navy / M", supplier_id: supplier, current_entity_id: entity, business_product_code: "Fixture/CK18", supplier_item_code: "CK-18", metadata: {} },
    { id: otherProduct, title: "Other supplier same article", supplier_id: otherSupplier, current_entity_id: entity, business_product_code: "Other/CK18", supplier_item_code: "CK-18", metadata: {} },
  ], itemMasters: [], lines: { [savedProduct]: savedLine }, codes: ["Fixture/CK18"] });
  if (process.env.PURCHASE_FINAL_CANCEL_ONLY !== "1") {
    const photoSelection = structuredClone(document); photoSelection.h.purchase_manual_entry = false;
    photoSelection.lines[0].supplierCode = "CK-18";
    const photoDraft = await openDraft(photoSelection);
    await page.getByRole("button", { name: "Edit supplier", exact: true }).click();
    const supplierPicker = page.getByRole("dialog", { name: "Supplier", exact: true });
    await expect(supplierPicker.getByRole("button", { name: /Example Textiles/ })).toHaveCount(1);
    await capture(page, out, "2387:2115", ["The photo-review supplier picker lists actual supplier fixture records.", "Back preserves the original selected supplier identity."]);
    await supplierPicker.getByRole("button", { name: "+ Add new supplier", exact: true }).click();
    const supplierForm = page.getByRole("dialog", { name: "New supplier", exact: true });
    await supplierForm.getByLabel("Supplier name", { exact: true }).fill("Staged photo supplier fixture");
    await expect(supplierForm.getByLabel("GSTIN · if available", { exact: true })).toHaveValue("");
    await capture(page, out, "2387:2153", ["Photo supplier creation stages entered values without changing the selected supplier.", "An unavailable GSTIN remains empty; Cancel makes no master or Purchase write."]);
    await supplierForm.getByRole("button", { name: "Back", exact: true }).click();
    await supplierPicker.getByRole("button", { name: "Back", exact: true }).click();
    const sourceLine = photoSelection.lines[0];
    const identity = page.getByRole("button", { name: "Edit " + sourceLine.name, exact: true });
    await identity.click();
    await page.getByRole("button", { name: "Select saved item", exact: true }).click();
    const contextualPicker = page.getByRole("dialog", { name: "Select saved item", exact: true });
    await expect(contextualPicker.getByText("Invoice item", { exact: true })).toBeVisible();
    await expect(contextualPicker.getByText("12 pcs · supplier article", {exact:true})).toBeVisible();
    const candidate = contextualPicker.getByRole("button", { name: /Cotton kurta/ });
    await candidate.click();
    await expect(contextualPicker.getByRole("button", {name: /Other supplier same article/})).toHaveCount(0);
    await capture(page, out, "2931:22481", ["Original invoice article and quantity remain visible.", "Only eligible products from this supplier can be selected. Confirmation updates the existing line."]);
    await contextualPicker.getByRole("button", {name: "Use selected item"}).click();
    await expect.poll(async () => (await stored(photoDraft.key)).lines[0].selectedProductId).toBe(savedProduct);
    const savedLines = (await stored(photoDraft.key)).lines;
    assert.equal(savedLines.length, photoSelection.lines.length);
    assert.equal(savedLines[0].id, sourceLine.id);
    for (const field of ["supplierCode", "qty", "rate", "receiptPartitions"]) assert.equal(savedLines[0][field], sourceLine[field]);
    await page.getByRole("button", { name: "Add item", exact: true }).click();
    const photoPicker = page.getByRole("dialog", { name: "Select saved item", exact: true });
    await photoPicker.getByLabel("Find saved item", { exact: true }).fill("CK-18");
    await expect(photoPicker.getByRole("button", { name: /Cotton kurta/ })).toHaveCount(1);
    await capture(page, out, "2387:2305", ["Photo review uses the same populated supplier-scoped saved-item search.", "The same-article product from another supplier is excluded."]);
    await photoPicker.getByRole("button", { name: "Create new item", exact: true }).click();
    const item = page.getByRole("dialog", { name: "New item", exact: true });
    await page.screenshot({ path: out + "/photo-new-item-awaiting-details-390.png" });
    for (const [label, value] of [["Item name · suggested", "Kids shirt"], ["Product type *", "shirt"], ["Supplier article *", "KS-LOCAL"], ["HSN *", "6205"], ["Quantity (pcs) *", "8"]]) await item.getByLabel(label, { exact: true }).fill(value);
    await item.getByLabel("Colour", { exact: true }).fill("White");
    await item.getByLabel("Size", { exact: true }).fill("6Y");
    await capture(page, out, "2387:2166", ["Entered new-item metadata remains on the photo-context invoice line.", "Optional garment photography and supplier GST remain unknown until supplied."]);
    await item.getByRole("button", { name: "Back", exact: true }).click();
  }
  const existingDraft = structuredClone(manual);
  delete existingDraft.sourceTotal;
  existingDraft.h.party = supplier; existingDraft.h.supplier_name = "Example Textiles · QA fixture";
  existingDraft.h.bill_no = "EX-SAVED-QA"; existingDraft.h.date = "2026-10-01";
  existingDraft.lines = [];
  const existing = await openDraft(existingDraft);
  if (process.env.PURCHASE_FINAL_CANCEL_ONLY !== "1") {
    await page.getByRole("button", { name: "Receiving location", exact: true }).click();
    const locations = page.getByRole("dialog", { name: "Receiving location", exact: true });
    await expect(locations.getByRole("radio", { name: "Main Godown", exact: true })).toBeChecked();
    await capture(page, out, "2389:6979", ["The focused location selector uses real branch-scoped location choices.", "The default Main Godown remains selected; Back cancels a staged choice without changing the draft."]);
    await locations.getByRole("radio", { name: "Showroom", exact: true }).check();
    await locations.getByRole("button", { name: "Back", exact: true }).click();
    assert.equal((await stored(existing.key)).h.godown, main);
    await page.getByRole("button", { name: "Receiving location", exact: true }).click();
    await locations.getByRole("radio", { name: "Showroom", exact: true }).check();
    await locations.getByRole("button", { name: "Use Showroom", exact: true }).click();
    await expect.poll(async () => (await stored(existing.key)).h.godown).toBe(showroom);
    await page.getByRole("button", { name: "Receiving location", exact: true }).click();
    await locations.getByRole("radio", { name: "Main Godown", exact: true }).check();
    await locations.getByRole("button", { name: "Use Main Godown", exact: true }).click();
    await expect.poll(async () => (await stored(existing.key)).h.godown).toBe(main);
  }
  const beforeCancelledSupplier = await stored(existing.key);
  await page.getByRole("button", { name: "Choose supplier", exact: true }).click();
  await page.getByRole("button", { name: "+ Add new supplier", exact: true }).click();
  let cancelledSupplierForm = page.getByRole("dialog", { name: "New supplier", exact: true });
  await cancelledSupplierForm.getByLabel("Supplier name", { exact: true }).fill("Cancelled supplier fixture");
  await cancelledSupplierForm.getByLabel("Phone", { exact: true }).fill("9999999999");
  await expect.poll(async () => JSON.parse((await stored(existing.key)).h.purchase_supplier_form_draft || "null")?.supplier_phone).toBe("9999999999");
  await page.reload();
  await page.getByRole("button", { name: "Choose supplier", exact: true }).click();
  cancelledSupplierForm = page.getByRole("dialog", { name: "New supplier", exact: true });
  await expect(cancelledSupplierForm.getByLabel("Supplier name", { exact: true })).toHaveValue("Cancelled supplier fixture");
  await expect(cancelledSupplierForm.getByLabel("Phone", { exact: true })).toHaveValue("9999999999");
  await cancelledSupplierForm.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("dialog", { name: "Supplier", exact: true }).getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("button", { name: "Choose supplier", exact: true })).toContainText(beforeCancelledSupplier.h.supplier_name);
  const afterCancelledSupplier = await stored(existing.key);
  for (const key of ["party", "supplier_name", "supplier_gstin", "supplier_phone", "supplier_address"]) assert.equal(afterCancelledSupplier.h[key], beforeCancelledSupplier.h[key], "Cancel does not replace the selected supplier's " + key);
  assert.equal(afterCancelledSupplier.h.purchase_supplier_create_request, undefined, "Cancelling an unsaved form starts no Supplier Master request");
  writeFileSync(out + "/supplier-cancel-proof.json", JSON.stringify({ result: "PASS", selectedSupplierId: afterCancelledSupplier.h.party, selectedName: afterCancelledSupplier.h.supplier_name, unsavedFieldsRecoveredAfterReload: true, noCreateRequest: true }, null, 2));
  if (process.env.PURCHASE_FINAL_CANCEL_ONLY === "1") return;
  await page.getByRole("button", { name: "Add invoice item", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Select saved item", exact: true });
  const result = picker.getByRole("button", { name: /Cotton kurta · Navy \/ M/ });
  await expect(result).toHaveCount(1);
  await expect(picker).not.toContainText("Other supplier same article");
  await expect(picker.getByRole("heading", { name: "Saved items", exact: true })).toBeVisible();
  await expect(picker.getByRole("button", { name: "Use selected item", exact: true })).toBeDisabled();
  await expect(picker.getByLabel("Find saved item")).toHaveAttribute("placeholder", "Search name or business code");
  await capture(page, out, "2387:5703", ["The populated picker shows the selected supplier's actual fixture product.", "A different supplier with the same article is excluded.", "Manual context and search hint match the approved source."]);
  await picker.getByLabel("Find saved item").fill("  CK-18  ");
  await expect(result).toHaveCount(1);
  await picker.getByLabel("Find saved item").fill("not-a-saved-article");
  await expect(result).toHaveCount(0);
  await expect(picker.getByRole("status")).toHaveText("No matching saved items.");
  await picker.getByLabel("Find saved item").fill("CK-18");
  await result.click();
  await expect(result).toHaveAttribute("aria-pressed", "true");
  assert.equal((await stored(existing.key)).lines.length, 0);
  await capture(page, out, "2947:26644", ["Saved item selected. The purchase has no line until explicitly confirmed."]);
  await picker.getByRole("button", { name: "Use selected item", exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Review purchase", exact: true })).toBeVisible();
  await expect.poll(async () => (await stored(existing.key)).lines[0]?.pid).toBe(savedProduct);
  await page.reload();
  await page.getByRole("heading", { name: "Review purchase", exact: true }).waitFor();
  assert.equal((await stored(existing.key)).lines[0].selectedProductId, savedProduct);
  await page.screenshot({ path: out + "/manual-saved-item-awaiting-receipt-390.png" });
  await page.locator(".purchase-receiving-action").click();
  await expect(page.locator(".purchase-receiving-count")).toHaveText("1 item · 12 pcs invoiced");
  await capture(page, out, "2387:4839", ["The manual existing-item receipt uses the same saved product.", "Invoiced quantity stays twelve; receiving is a separate edit."]);
  await page.getByRole("dialog", {name:"Received items", exact:true}).getByRole("button", { name: "Done", exact: true }).click();
  await capture(page, out, "2387:5777", ["The selected canonical saved product survives reload and explicit receipt confirmation.", "The manual existing-item review is ready for its financial preview."]);
  async function preview(fitNode, fullNode) {
    if (await page.getByRole("list", { name: "Details to check" }).isVisible()) writeFileSync(out + "/preview-blocking-details.txt", await page.getByRole("list", { name: "Details to check" }).innerText());
    await expect(page.getByRole("button", { name: "Review purchase entry", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Review purchase entry", exact: true }).click();
    const view = page.getByRole("dialog", { name: "Purchase entry preview", exact: true });
    await expect(view.getByRole("button", { name: "Confirm purchase", exact: true })).toBeEnabled();
    await capture(page, out, fitNode, ["Preview projects the actual retained draft without posting.", "The confirmation remains explicit and Back preserves the draft."]);
    if (fullNode) {
      await view.getByRole("button", { name: "View purchase document", exact: true }).click();
      await view.getByRole("button", { name: "Full document · open to read all details", exact: true }).click();
      await expect(view.getByRole("button", { name: "Confirm purchase", exact: true })).toHaveCount(0);
      await expect(view.getByRole("button", { name: "Close preview", exact: true })).toBeVisible();
      await capture(page, out, fullNode, ["Full document preserves all invoice content in its scrollable view.", "Close preview returns to fit review; it does not confirm or leave the purchase."]);
      await view.getByRole("button", { name: "Close preview", exact: true }).click();
      await view.getByRole("button", { name: "Back to summary", exact: true }).click();
      await expect(view.getByRole("button", { name: "Confirm purchase", exact: true })).toBeEnabled();
    }
    await view.getByRole("button", { name: "Back to items", exact: true }).click();
  }
  await preview("2387:6379", "2387:6527");
  const photo = structuredClone(document); photo.h.purchase_manual_entry = false;
  photo.h.physical_receipt_confirmed = false;
  async function receiving() {
    const current = await openDraft(photo);
    await page.getByRole("heading", { name: "Review purchase", exact: true }).waitFor();
    await page.locator(".purchase-receiving-action").click();
    await page.getByRole("dialog", { name: "Received items", exact: true }).waitFor();
    return current;
  }
  async function verifySaved(current, received, locations) {
    await page.getByRole("dialog", {name:"Received items", exact:true}).getByRole("button", { name: "Done", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Received items", exact: true })).toHaveCount(0);
    await expect.poll(async () => (await stored(current.key)).lines.reduce((n, l) => n + Number(l.receivedQty), 0)).toBe(received);
    const saved = await stored(current.key);
    assert.deepEqual(saved.lines.map(l => [l.qty, l.rate, l.gst]), document.lines.map(l => [l.qty, l.rate, l.gst]));
    if (locations) assert.equal(new Set(saved.lines.flatMap(l => JSON.parse(l.receiptPartitions).filter(p => p.quantity > 0).map(p => p.location))).size, locations);
    return saved;
  }
  let current = await receiving();
  await page.getByLabel("Received Cotton kurta", { exact: true }).fill("8");
  await expect(page.getByLabel("Cotton kurta allocation 1", { exact: true })).toHaveValue("8");
  await verifySaved(current, 16, 1);
  await capture(page, out, "2387:4304", ["The reviewed invoice remains twenty pieces with full original rates/tax.", "Only sixteen pieces are allocated as received; four remain pending."]);
  current = await receiving();
  await page.getByRole("button", { name: "Add location", exact: true }).first().click();
  await page.getByLabel("Cotton kurta location 2", { exact: true }).selectOption(showroom);
  await page.getByLabel("Cotton kurta allocation 2", { exact: true }).fill("5");
  await page.getByLabel("Cotton kurta allocation 1", { exact: true }).fill("7");
  await verifySaved(current, 20, 2);
  await capture(page, out, "2387:4372", ["The review retains both explicitly chosen stock locations.", "Splitting custody changes neither invoice quantity nor financial liability."]);
  await preview("2387:3431");
  current = await receiving();
  await page.getByRole("button", { name: "Add location", exact: true }).nth(1).click();
  await page.getByLabel("Kids shirt location 2", { exact: true }).selectOption(showroom);
  await page.getByLabel("Kids shirt allocation 2", { exact: true }).fill("3");
  await page.getByLabel("Kids shirt allocation 1", { exact: true }).fill("5");
  await expect(page.locator(".purchase-receiving-summary")).toHaveText("20 of 20 pcs received");
  await capture(page, out, "2387:4440", ["Kids shirt is explicitly split five Main Godown plus three Showroom.", "Cotton remains twelve; total received equals the twenty invoiced pieces."]);
  await verifySaved(current, 20, 2);
  await capture(page, out, "2387:4603", ["The reviewed Kids allocation retains two locations after Continue.", "The invoice amounts remain unchanged."]);
  current = await receiving();
  await page.getByLabel("Received Cotton kurta", { exact: true }).fill("8");
  await page.getByRole("button", { name: "Add location", exact: true }).first().click();
  await page.getByLabel("Cotton kurta location 2", { exact: true }).selectOption(showroom);
  await page.getByLabel("Cotton kurta allocation 2", { exact: true }).fill("4");
  await page.getByLabel("Cotton kurta allocation 1", { exact: true }).fill("4");
  await expect(page.locator(".purchase-receiving-summary")).toHaveText("16 received · 4 pending");
  await capture(page, out, "2387:4449", ["A partial receipt can use two explicit locations.", "Four pending pieces are not assigned stock or a location by inference."]);
  await verifySaved(current, 16, 2);
  await capture(page, out, "2387:4535", ["Review preserves partial receiving and both actual locations.", "All twenty pieces remain on the financial invoice."]);
  current = await receiving();
  await page.getByLabel("Received Kids shirt", { exact: true }).fill("6");
  await expect(page.getByLabel("Kids shirt allocation 1", { exact: true })).toHaveValue("6");
  await expect(page.locator(".purchase-receiving-summary")).toHaveText("18 received · 2 pending");
  await capture(page, out, "2387:4458", ["Kids shirt can be received partially without changing Cotton quantities.", "Explicit custody must equal the received quantity."]);
  await verifySaved(current, 18, 1);
  await capture(page, out, "2387:4467", ["Review identifies Kids shirt as the pending item.", "The original invoice quantities and rates survive receiving edits."]);
  current = await receiving();
  await verifySaved(current, 20, 1);
  await preview("2387:3058", "2387:3206");
  const newManual = structuredClone(document);
  newManual.h.purchase_manual_entry = true; newManual.h.physical_receipt_confirmed = false;
  delete newManual.sourceTotal; newManual.lines = [structuredClone(document.lines[1])];
  newManual.lines[0].pid = ""; newManual.lines[0].purchaseNewItem = true;
  await openDraft(newManual);
  await page.screenshot({ path: out + "/manual-new-item-awaiting-receipt-390.png" });
  await page.locator(".purchase-receiving-action").click();
  await expect(page.locator(".purchase-receiving-count")).toHaveText("1 item · 8 pcs invoiced");
  await capture(page, out, "2387:4847", ["Manual new-item receiving uses eight actual invoiced pieces.", "The stock allocation remains separate from the full financial invoice."]);
  await page.getByRole("dialog", {name:"Received items", exact:true}).getByRole("button", { name: "Done", exact: true }).click();
  await capture(page, out, "2387:5973", ["The manual new-item review has one actual fictional invoice line and an explicitly confirmed receipt.", "No original supplier file is fabricated; financial preview is enabled."]);
  await preview("2387:6107", "2387:6255");
  await page.getByRole("button", { name: "White 6Y 8", exact: true }).click();
  await page.getByRole("dialog", { name: "Colours & sizes", exact: true }).waitFor();
  await expect(page.getByLabel("Variant 1 quantity", { exact: true })).toHaveValue("8");
  await capture(page, out, "2387:2573", ["The exact Kids shirt colour/size editor retains its eight invoiced pieces.", "Done preserves the original single product identity and explicit variant allocation."]);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  const uncertainTax = structuredClone(photo); uncertainTax.h.physical_receipt_confirmed = true;
  uncertainTax.lines[0].ocrUnresolved = "Verify printed HSN before confirming";
  const uncertainCurrent = await openDraft(uncertainTax);
  await expect(page.getByRole("button", { name: "Review purchase entry", exact: true })).toBeDisabled();
  await capture(page, out, "2387:1698", ["A labelled fictional uncertain-HSN fixture remains unresolved despite retaining known invoice values.", "The full original supplier total stays visible; no uncertainty is silently cleared."]);
  await expect(page.getByRole("button", { name: "Edit supplier", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Create separate item|Create new item/ })).toHaveCount(0);
  await capture(page, out, "2387:2785", ["Approved decision A maps obsolete P07 to current item-first2047 with the uncertainty state1698; the obsolete composition is not reproduced.", "Supplier/source identity, original total, inline item correction, Save draft and blocked preview remain available; subsequent actions verify correction and receiving."]);
  await page.getByText("Invoice and delivery details", { exact: true }).click();
  await page.getByRole("button", { name: "Edit invoice details", exact: true }).click();
  const invoiceEditor = page.getByRole("dialog", { name: "Invoice details", exact: true });
  await expect(invoiceEditor.getByLabel("Invoice no.", { exact: true })).toHaveValue(String(photo.h.bill_no));
  await expect(invoiceEditor.getByLabel("Date", { exact: true })).toHaveValue(String(photo.h.date));
  await expect(invoiceEditor.getByLabel("Receive at", { exact: true })).toHaveValue(main);
  await page.screenshot({ path: out + "/approved-p07-invoice-editor-390.png" });
  await invoiceEditor.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByText("Invoice and delivery details", { exact: true }).click();
  await page.locator(".purchase-review-content").evaluate(element => { element.scrollTop = 0; });
  await page.locator(".purchase-review-attention").getByRole("button").click();
  await expect(page.getByLabel("Cotton kurta HSN", { exact: true })).toHaveValue(String(photo.lines[0].hsn));
  await expect(page.getByRole("button", { name: "Confirm item details", exact: true })).toBeEnabled();
  await expect(page.locator(".purchase-review-search")).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".purchase-source-card")).toBeInViewport({ ratio: 1 });
  await capture(page, out, "2387:1764", ["The actual inline HSN/GST fields retain source values for explicit operator confirmation.", "Search and supplier identity remain in view, and the original invoice total is unchanged."]);
  assert((await stored(uncertainCurrent.key)).lines[0].ocrUnresolved, "Merely opening the editor does not confirm uncertain extraction");
  await page.getByRole("button", { name: "Confirm item details", exact: true }).click();
  await expect.poll(async () => Boolean((await stored(uncertainCurrent.key)).lines[0].ocrUnresolved)).toBe(false);
  const taxDraft = structuredClone(photo); taxDraft.lines[0].hsn = ""; taxDraft.lines[0].gst = "";
  taxDraft.h.physical_receipt_confirmed = true;
  await openDraft(taxDraft);
  await expect(page.getByRole("button", { name: "Review purchase entry", exact: true })).toBeDisabled();
  await expect(page.locator(".purchase-review-attention")).toContainText("1 detail needs checking");
  await expect(page.getByRole("button", { name: "HSN Not set · GST Not set", exact: true })).toBeVisible();
  await page.screenshot({ path: out + "/missing-tax-values-blocked-390.png" });
  await page.getByRole("button", { name: "Discounts, charges & GST Edit ›", exact: true }).click();
  await page.getByRole("heading", { name: "Purchase needs details", exact: true }).waitFor();
  await capture(page, out, "2387:3027", ["The missing-tax screen reports pending validation and no recorded Purchase.", "Review returns to the original item instead of inferring GST."]);
  await page.getByRole("button", { name: "Review item tax details", exact: true }).click();
  await expect(page.getByLabel("Cotton kurta HSN", { exact: true })).toHaveValue("");
  await expect(page.getByRole("button", { name: "Confirm item details", exact: true })).toBeDisabled();
  await page.screenshot({ path: out + "/missing-tax-editor-blocked-390.png" });
  await page.getByLabel("Cotton kurta HSN", { exact: true }).fill("6206");
  await page.getByLabel("Cotton kurta GST rate %", { exact: true }).fill("5");
  await page.getByRole("button", { name: "Confirm item details", exact: true }).click();
  await expect(page.locator(".purchase-review-attention")).toHaveCount(0);
  writeFileSync(out + "/tax-correction-diagnostic.txt", await page.locator("body").innerText());
  await expect(page.getByRole("button", { name: "Review purchase entry", exact: true })).toBeEnabled();
  const allocationDraft = structuredClone(document); allocationDraft.h.purchase_manual_entry = false;
  allocationDraft.h.physical_receipt_confirmed = true; // Preserve the actual9240 supplier total while testing the independent allocation error.
  allocationDraft.lines[0].receiptVariantPlan = JSON.stringify([{ colour: "Navy", size: "M", quantity: 8 }, { colour: "Navy", size: "L", quantity: 4 }]);
  allocationDraft.lines[0].receiptPartitions = JSON.stringify([{ id: "m", colour: "Navy", size: "M", quantity: 6, location: main }, { id: "l", colour: "Navy", size: "L", quantity: 4, location: main }]);
  const allocationCurrent = await openDraft(allocationDraft);
  await expect(page.locator(".purchase-item-validation")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Review purchase entry", exact: true })).toHaveCount(0);
  await expect(page.locator(".purchase-review-search")).toBeInViewport({ ratio: 1 });
  await capture(page, out, "2389:6913", ["Under-assigned known variants are flagged at the original invoice line.", "The UI offers the existing quantity editor; it does not invent an M/L split or post stock."]);
  await page.getByRole("button", { name: "Go to first issue", exact: true }).click();
  await page.getByRole("dialog", { name: "Colours & sizes", exact: true }).waitFor();
  await page.getByLabel("Variant 1 quantity", { exact: true }).fill("8");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.locator(".purchase-receiving-action").click();
  await page.getByRole("dialog", {name:"Received items", exact:true}).getByRole("button", { name: "Done", exact: true }).click();
  writeFileSync(out + "/allocation-correction-diagnostic.json", JSON.stringify({ body: await page.locator("body").innerText(), doc: await stored(allocationCurrent.key) }, null, 2));
  await expect(page.getByRole("button", { name: "Review purchase entry", exact: true })).toBeEnabled();
};

exports.cameraStates = async ({ page, out, base, document, entity, retainedDrafts }) => {
  // A real browser MediaStream from a labeled synthetic canvas, never device acceptance.
  await page.addInitScript(() => {
    window.__purchaseCameraRequests = 0;
    window.__purchaseCameraTracks = [];
    navigator.mediaDevices.getUserMedia = async () => {
      window.__purchaseCameraRequests++;
      const canvas = document.createElement("canvas"); canvas.width = 960; canvas.height = 1280;
      const g = canvas.getContext("2d");
      g.fillStyle = "#e2e7ef"; g.fillRect(0, 0, 960, 1280);
      for (let y = 40; y < 1200; y += 40) { g.fillStyle = y % 80 ? "#29232e" : "#8b9ec4"; g.fillRect(80, y, 800, 12); }
      g.fillStyle = "white"; g.fillRect(100, 500, 760, 180); g.fillStyle = "#29232e"; g.font = "30px sans-serif";
      g.fillText("SYNTHETIC CAMERA TEST", 130, 590);
      const stream = canvas.captureStream(10);
      window.__purchaseCameraTracks.push(...stream.getVideoTracks());
      const timer = setInterval(() => { g.fillStyle = Date.now() % 2 ? "#29232e" : "#8b9ec4"; g.fillRect(0, 0, 5, 5); }, 100);
      stream.getVideoTracks()[0].addEventListener("ended", () => clearInterval(timer), { once: true });
      return stream;
    };
  });
  const draft = structuredClone(document); draft.id = randomUUID(); delete draft.recordId; draft.confirmed = false;
  draft.h.purchase_stage = "draft"; draft.h.purchase_manual_entry = true;
  draft.lines[0].colour = "Navy"; draft.lines[0].size = "M";
  draft.lines[0].receiptPartitions = JSON.stringify([{ id: "m", colour: "Navy", size: "M", quantity: 8, location: draft.h.godown }, { id: "l", colour: "Navy", size: "L", quantity: 4, location: draft.h.godown }]);
  draft.lines[1].colour = "White"; draft.lines[1].size = "6Y";
  const key = `threadflo:draft:v1:bg-main:u-owner:${entity}:pe:${draft.id}`;
  retainedDrafts.set(key, { savedAt: Date.now(), doc: draft });
  await page.goto(base + "/purchase");
  await page.evaluate(({ key, doc }) => localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), doc })), { key, doc: draft });
  await page.goto(base + "/purchase/purchase-entry?draft=" + draft.id);
  await page.getByRole("heading", { name: "Review purchase", exact: true }).waitFor();
  await page.getByRole("button", { name: "Add photo for Cotton kurta", exact: true }).click();
  const video = page.locator(".purchase-item-viewfinder video");
  const ready = async () => {
    try { await expect.poll(() => video.evaluate(v => v.videoWidth > 0 && v.readyState >= 2 && v.srcObject?.getVideoTracks().some(t => t.readyState === "live")), { timeout: 5000 }).toBe(true); }
    catch (error) {
      writeFileSync(out + "/camera-failure-state.json", JSON.stringify(await page.evaluate(() => ({ requests: window.__purchaseCameraRequests, videos: [...document.querySelectorAll("video")].map(v => ({ width: v.videoWidth, ready: v.readyState, attached: Boolean(v.srcObject) })), tracks: window.__purchaseCameraTracks.map(t => t.readyState) })), null, 2));
      throw error;
    }
  };
  await ready();
  await expect(page.getByRole("button", { name: "Take photo", exact: true })).toBeEnabled();
  await capture(page, out, "2387:2601", ["A browser MediaStream reaches the live video with decoded frames.", "The shutter is enabled only after readiness; this is simulated camera evidence, not physical hardware."]);
  await page.getByRole("button", { name: "Take photo", exact: true }).click();
  await page.getByRole("heading", { name: "Item photo", exact: true }).waitFor();
  await expect(page.getByRole("img", { name: "Item photo to check", exact: true })).toBeVisible();
  await capture(page, out, "2387:2615", ["Taking a frame produces actual review image bytes from the simulated stream.", "The photo is not retained until Use photo."]);
  await page.getByRole("button", { name: "Retake", exact: true }).click();
  await page.getByRole("heading", { name: "Add photo", exact: true }).waitFor();
  await ready();
  await expect.poll(() => page.evaluate(() => window.__purchaseCameraRequests)).toBeGreaterThanOrEqual(2);
  await page.getByRole("button", { name: "Take photo", exact: true }).click();
  await page.getByRole("heading", { name: "Item photo", exact: true }).waitFor();
  await page.getByRole("button", { name: "Use photo", exact: true }).click();
  await page.getByRole("heading", { name: "Review purchase", exact: true }).waitFor();
  await page.getByRole("button", { name: "View photo for Cotton kurta", exact: true }).click();
  await page.getByRole("heading", { name: "Item photo", exact: true }).waitFor();
  await page.getByRole("button", { name: "Retake", exact: true }).click();
  await ready();
  await page.screenshot({ path: out + "/camera-retake-live-390.png" });
  const proof = await page.evaluate(() => ({ requests: window.__purchaseCameraRequests, tracks: window.__purchaseCameraTracks.map(t => t.readyState), physicalDeviceVerified: false }));
  assert.ok(proof.requests >= 3, "Retake after both captured and saved-photo review reacquires the stream");
  assert.equal(proof.tracks.filter(state => state === "live").length, 1, "Only the current live camera owns an active track");
  writeFileSync(out + "/camera-retake-proof.json", JSON.stringify(proof, null, 2));
  await page.getByRole("button", { name: "Back", exact: true }).click();
  // Verify the other product contexts independently. The first scenario keeps
  // its explicit offline upload failure; do not relabel that as a clean photo.
  const otherDraft = structuredClone(draft); otherDraft.id = randomUUID();
  otherDraft.lines = otherDraft.lines.map(line => ({ ...line, id: randomUUID() }));
  const otherKey = `threadflo:draft:v1:bg-main:u-owner:${entity}:pe:${otherDraft.id}`;
  retainedDrafts.set(otherKey, { savedAt: Date.now(), doc: otherDraft });
  await page.evaluate(({ key, doc }) => localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), doc })), { key: otherKey, doc: otherDraft });
  await page.goto(base + "/purchase/purchase-entry?draft=" + otherDraft.id);
  await page.getByRole("heading", { name: "Review purchase", exact: true }).waitFor();
  await page.getByRole("button", { name: "Add photo for Kids shirt", exact: true }).click();
  await ready();
  await capture(page, out, "2387:2635", ["The optional camera opens with the correct Kids shirt / White / 6Y context.", "Decoded simulated-browser frames enable capture without claiming a physical device."]);
  await page.getByRole("button", { name: "Take photo", exact: true }).click();
  await page.getByRole("heading", { name: "Item photo", exact: true }).waitFor();
  await capture(page, out, "2387:2649", ["The review image belongs to the selected Kids variant.", "Retake returns to a fresh live stream without overwriting the Cotton photograph."]);
  await page.getByRole("button", { name: "Retake", exact: true }).click(); await ready();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: /^Navy.*M 8.*L 4/ }).click();
  await page.getByRole("dialog", { name: "Colours & sizes", exact: true }).getByRole("button", { name: "Photo for Navy L", exact: true }).click();
  await ready();
  await capture(page, out, "2387:2669", ["The photo flow targets Cotton / Navy / L separately from its M variant.", "No product or stock identity is created by opening the camera."]);
  await page.getByRole("button", { name: "Take photo", exact: true }).click();
  await page.getByRole("heading", { name: "Item photo", exact: true }).waitFor();
  await capture(page, out, "2387:2679", ["The captured review retains the L context and source article.", "Retake discards the unretained candidate and reopens the live stream."]);
  await page.getByRole("button", { name: "Retake", exact: true }).click(); await ready();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  const invoiceDraft = randomUUID();
  await page.evaluate(() => localStorage.setItem("threadflo:invoice-scan-auto", "manual"));
  await page.goto(`${base}/purchase/purchase-entry?source=photo&draft=${invoiceDraft}`);
  await expect(page.getByRole("button", { name: "Capture invoice page", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Read invoice", exact: true })).toBeDisabled();
  await capture(page, out, "2387:1047", ["The invoice scanner reaches ready decoded browser video with zero retained pages.", "Read invoice remains disabled until an original page is retained; physical hardware is not accepted."]);
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  const upload = page.getByRole("dialog", { name: "Choose invoice file", exact: true });
  await expect(upload.getByRole("button", { name: "Photo library", exact: true })).toBeVisible();
  await expect(upload.getByRole("button", { name: "Browse files · PDF", exact: true })).toBeVisible();
  await capture(page, out, "2387:1532", ["The upload chooser exposes actual photo-library and PDF controls.", "Cancel returns to the unchanged live invoice capture."]);
  await upload.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.evaluate(() => {
    window.__failInvoicePageSave = true;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, ...rest) {
      if (window.__failInvoicePageSave && this.name === "photos" && value?.invoiceScan?.role === "page") throw new DOMException("Simulated device quota failure", "QuotaExceededError");
      return put.call(this, value, ...rest);
    };
  });
  const originalBytes = readFileSync("public/design-review-assets/supplier-page-1.png");
  await page.getByLabel("Invoice document file", { exact: true }).setInputFiles({ name: "existing-repository-supplier-page-1.png", mimeType: "image/png", buffer: originalBytes });
  await expect(page.getByRole("button", { name: "Retry saving", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Read invoice", exact: true })).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Unsaved original invoice photo", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Capture invoice page", exact: true })).toBeDisabled();
  await capture(page, out, "2387:1564", ["An actual IndexedDB page-write failure retains the unsaved candidate for explicit retry.", "Reading/posting remains blocked; the fixture source bytes are not replaced or lost."]);
  await page.evaluate(() => { window.__failInvoicePageSave = false; });
  await page.getByRole("button", { name: "Retry saving", exact: true }).click();
  await expect(page.getByRole("button", { name: "Review captured page 1", exact: true })).toBeVisible();
  const retainedHash = await page.evaluate(async target => {
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open("threadflo-purchase-photos-v1", 1); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const rows = await new Promise((resolve, reject) => { const r = db.transaction("photos").objectStore("photos").getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const row = rows.find(row => row.target.targetId === target && row.invoiceScan?.role === "page" && row.invoiceScan.active);
    const hash = await crypto.subtle.digest("SHA-256", await row.file.arrayBuffer());
    return [...new Uint8Array(hash)].map(n => n.toString(16).padStart(2, "0")).join("");
  }, invoiceDraft);
  assert.equal(retainedHash, createHash("sha256").update(originalBytes).digest("hex"));
  await page.getByRole("button", { name: "Read invoice", exact: true }).click();
  // This credential-disabled server cannot reserve an upload. The real loading
  // state is verified separately by purchase-capture-recovery-e2e.ts against
  // actual local Auth/private Storage, with the real response delayed.
  await page.getByRole("heading", { name: "Invoice reading paused", exact: true }).waitFor();
  await capture(page, out, "2387:1557", ["Unavailable upload configuration pauses reading with the actual retained original intact.", "Retry, review saved pages and manual continuation remain available; no OCR result is substituted."]);
  await page.getByRole("button", { name: "Enter manually", exact: true }).click();
  await expect(page.getByRole("button", { name: "View saved supplier invoice", exact: true })).toBeVisible();
  await capture(page, out, "2947:26774", ["Saved original invoice action remains available after manual recovery."]);
  await page.getByRole("button", { name: "View saved supplier invoice" }).click();
  await expect(page.getByRole("dialog", { name: "Original supplier invoice" })).toBeVisible();
  await page.getByRole("button", { name: "Back to purchase", exact: true }).last().click();
  writeFileSync(out + "/invoice-recovery-proof.json", JSON.stringify({ retainedHash, originalBytes: originalBytes.length, simulatedQuotaFailure: true, successfulRetry: true, manualContinuationRetainsOriginal: true, providerResultSubstituted: false }, null, 2));
};

exports.incrementalVariantState = async ({ page, out, base, document, entity, main, retainedDrafts }) => {
  const draft = structuredClone(document); draft.id = randomUUID(); delete draft.recordId; draft.confirmed = false;
  draft.h.purchase_manual_entry = true; draft.h.physical_receipt_confirmed = true; draft.h.purchase_stage = "draft";
  draft.lines[0].receivedQty = 8;
  draft.lines[0].receiptVariantPlan = JSON.stringify([{ colour: "Navy", size: "M", quantity: 8 }, { colour: "Navy", size: "L", quantity: 4 }]);
  draft.lines[0].receiptPartitions = JSON.stringify([{ id: "navy-m", colour: "Navy", size: "M", quantity: 8, location: main }, { id: "navy-l", colour: "Navy", size: "L", quantity: 0, location: main }]);
  const key = `threadflo:draft:v1:bg-main:u-owner:${entity}:pe:${draft.id}`;
  retainedDrafts.set(key, { savedAt: Date.now(), doc: draft });
  await page.goto(base + "/purchase");
  await page.evaluate(({ key, doc }) => localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), doc })), { key, doc: draft });
  await page.goto(base + "/purchase/purchase-entry?draft=" + draft.id);
  await page.getByRole("heading", { name: "Review purchase", exact: true }).waitFor();
  await page.locator(".purchase-receiving-action").click();
  await page.getByLabel("Received Cotton kurta", { exact: true }).fill("12");
  const large = page.getByLabel("Cotton kurta Navy L quantity at location 1", { exact: true });
  await expect(large).toBeVisible();
  await expect(large).toHaveValue("0");
  await large.fill("4");
  await page.getByLabel("Cotton kurta  quantity at location 1", { exact: true }).fill("0");
  await expect(page.locator(".purchase-receiving-summary")).toHaveText("20 of 20 pcs received");
  await page.screenshot({ path: out + "/incremental-variant-editor-390.png" });
  await page.getByRole("dialog", {name:"Received items", exact:true}).getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Received items", exact: true })).toHaveCount(0);
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).doc, key);
  assert.deepEqual(saved.lines.map(l => [l.qty, l.rate]), document.lines.map(l => [l.qty, l.rate]));
  assert.deepEqual(JSON.parse(saved.lines[0].receiptPartitions).filter(p => p.quantity > 0).map(p => [p.colour, p.size, p.quantity]), [["Navy", "M", 8], ["Navy", "L", 4]]);
  writeFileSync(out + "/incremental-variant-proof.json", JSON.stringify({ result: "PASS", invoiceQuantities: saved.lines.map(l => l.qty), receivedQuantities: saved.lines.map(l => l.receivedQty), retainedVariantPlan: saved.lines[0].receiptVariantPlan }, null, 2));
};
