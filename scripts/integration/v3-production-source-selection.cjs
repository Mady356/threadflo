/** Two genuine make-to-order sales in a local owner workspace. Source selection and cancel must leave both orders unplanned. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");
const { expect } = require("@playwright/test");
const { base, openLocalOwner } = require("./v3-local-owner.cjs");

async function main() {
  const [configFile, output] = process.argv.slice(2);
  assert(configFile && output);
  const config = JSON.parse(await fs.readFile(configFile));
  assert(["127.0.0.1:55722", "127.0.0.1:56072"].includes(new URL(config.DB_URL).host));
  const { branch, context, browser } = await openLocalOwner(configFile, "PlanningSources");
  const db = new Client({connectionString: config.DB_URL});
  try {
    await db.connect();
    await fs.mkdir(output, {recursive:true});
    const me = await (await context.request.get(base + "/api/auth/me")).json();
    const references = [];
    for (const [name, quantity, instructions] of [["North shop", 2, "Retain the narrow cuff"], ["Market shop", 3, "Keep the longer hem"]]) {
      const customer = randomUUID();
      await db.query("insert into customers(id,business_group_id,name) values($1,$2,$3)", [customer, me.user.businessId, name]);
      const order = {id:randomUUID(), entity:branch, reference:"", revision:0, status:"open",
        customer:{id:customer,name,phone:""}, neededBy:"",
        lines:[{id:randomUUID(), kind:"custom", name:"Cotton kurta", code:"LOCAL-NAVY", colour:"Navy", size:"M",
          quantity,unit:"pcs",estimatedRate:900,fulfilment:"Make",instructions,invoiced:0,cancelled:0,instructionVersion:1}]};
      const result = await context.request.post(base + "/api/sales/orders", {data:{entity:branch,operation:randomUUID(),action:"save",order}});
      const body = await result.json();
      assert(result.ok(), body.error || String(result.status()));
      references.push({id:order.id, reference:body.order.reference, instructions});
    }
    const url = base + "/api/production/orders?" + new URLSearchParams({entity:branch,view:"demand"});
    const before = await (await context.request.get(url)).json();
    assert.deepEqual(before.pending.map(s=>s.id).sort(), references.map(s=>s.id).sort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", e=>errors.push(e.message));
    const captures = [];
    async function capture(node) {
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map(img=>img.decode().catch(()=>{})));
        document.activeElement?.blur();
      });
      const file = node.replace(":", "-") + ".png";
      await page.screenshot({path:path.join(output,file),animations:"disabled"});
      captures.push({node,file,route:new URL(page.url()).pathname});
    }
    await page.goto(base + "/production?entity=" + branch + "&section=orders");
    await page.getByRole("button",{name:"New Production Order",exact:true}).click();
    const fromOrders = page.getByRole("button",{name:/^From Sales Orders/});
    await expect(fromOrders).toBeVisible();
    await capture("2940:24003");
    await fromOrders.click();
    const task = page.getByRole("dialog",{name:"Select Sales Orders",exact:true});
    await expect(task.getByRole("checkbox")).toHaveCount(2);
    await expect(task.getByRole("button",{name:"Continue with 0 lines"})).toBeDisabled();
    await capture("2941:26607");
    for (const [i, row] of references.entries()) {
      const choice = task.getByRole("checkbox",{name:row.reference + " Cotton kurta",exact:true});
      await choice.check();
      await expect(choice).toBeChecked();
      await task.getByRole("button",{name:"View source details for " + row.reference + " Cotton kurta"}).click();
      const detail = page.getByRole("dialog",{name:row.reference,exact:true});
      await expect(detail.getByText(row.instructions,{exact:true})).toBeVisible();
      await expect(detail.getByRole("link",{name:"View original Sales Order"})).toHaveAttribute("href","/sales/orders?id="+row.id+"&entity="+branch);
      await detail.getByRole("button",{name:"Close",exact:true}).click();
      await expect(choice).toBeChecked();
      await capture(i ? "2940:24042" : "2941:26655");
    }
    await task.getByRole("button",{name:"Cancel",exact:true}).click();
    await expect(fromOrders).toBeVisible();
    await fromOrders.click();
    await expect(task.getByRole("button",{name:"Continue with 0 lines"})).toBeDisabled();
    const after = await (await context.request.get(url)).json();
    assert.deepEqual(after,before);
    await page.goto(base + "/sales/orders");
    const orders = page.locator("a.so-order-row");
    await expect(orders).toHaveCount(2);
    await expect(page.getByRole("heading",{name:"Open Sales Orders",exact:true})).toBeVisible();
    await capture("2956:27156");
    await page.getByRole("button",{name:"Filter Sales Orders",exact:true}).click();
    await page.getByRole("button",{name:"Needs production",exact:true}).click();
    await page.getByRole("button",{name:"Show matching orders",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Needs production",exact:true})).toBeVisible();
    for (const row of references) {
      const link = orders.filter({hasText:row.reference});
      await expect(link).toHaveAttribute("href","/sales/orders?id="+row.id);
      await expect(link).toContainText("unplanned");
    }
    await capture("2956:27244");
    await page.getByRole("button",{name:"Filter Sales Orders",exact:true}).click();
    await page.getByText("Sales views and actions",{exact:true}).click();
    await page.getByRole("link",{name:"Customer alterations",exact:true}).click();
    await expect(page.getByRole("dialog",{name:"Filter Sales Orders"})).toHaveCount(0);
    await expect(page.getByRole("heading",{name:"Customer alterations",exact:true})).toBeVisible();
    const index = base + "/production?entity=" + branch + "&section=orders";
    const unitCount = async () => (await db.query("select count(*)::int AS count from inventory_units where company_entity_id=$1", [branch])).rows[0].count;
    const beforeStock = await unitCount();
    const plans = [];
    for (const kind of ["single", "batch", "stock"]) {
      await page.goto(index);
      await page.getByRole("button", {name:"New Production Order", exact:true}).click();
      if (kind === "stock") {
        await page.getByRole("button", {name:/^For stock/}).click();
      } else {
        await fromOrders.click();
        for (const source of kind === "single" ? references.slice(0, 1) : references) {
          await task.getByRole("checkbox", {name:source.reference + " Cotton kurta", exact:true}).check();
        }
        await task.getByRole("button", {name:kind === "single" ? "Continue with 1 line" : "Continue with 2 lines"}).click();
      }
      const form = page.getByRole("dialog", {name:"Production Order",exact:true});
      const title = {single:"North shop kurta",batch:"Navy finishing",stock:"Stock finishing"}[kind];
      await form.getByLabel("Production Order name").fill(title);
      await form.getByLabel("Production work type").fill("Embroidery");
      if (kind === "single") await form.getByLabel("Planned quantity 1").fill("1");
      if (kind === "stock") {
        await form.getByLabel("Planned item 1").fill("Finished panels");
        await form.getByLabel("Planned quantity 1").fill("4");
        await form.getByLabel("Planned unit 1").selectOption("sets");
        await form.getByRole("button",{name:/^Instructions Add instructions/}).click();
        await form.getByLabel("Production instructions").fill("Finish all panel edges");
        await form.getByRole("button",{name:"Save instructions",exact:true}).click();
      }
      await capture({single:"2941:25054",batch:"2941:23944",stock:"2941:24989"}[kind]);
      const ack = page.waitForResponse(res => res.request().method() === "POST" && new URL(res.url()).pathname === "/api/production/orders");
      await form.getByRole("button",{name:"Create Production Order",exact:true}).click();
      const saved = await ack;
      const body = await saved.json();
      assert(saved.ok(), body.error || String(saved.status()));
      const plan = body.order;
      assert.equal(plan.name,title);
      assert.equal(plan.entity, branch);
      assert.equal(plan.items.reduce((n, row) => n + row.quantity, 0), kind === "single" ? 1 : 4);
      if (kind === "stock") {
        assert.equal(plan.items[0].unit, "sets");
        assert.equal(plan.items[0].instructions.text, "Finish all panel edges");
      } else {
        const allocated = kind === "batch" ? references : references.slice(0,1);
        assert.equal(plan.sourceAllocations.length,allocated.length);
        for (const source of allocated) {
          const allocation = plan.sourceAllocations.find(a => a.orderId === source.id);
          assert(allocation);
          const item = plan.items.find(row => row.id === allocation.itemId);
          assert.equal(item.instructions.text,source.instructions);
          assert.equal(allocation.quantity,source.id === references[0].id ? 1 : 3);
        }
      }
      await expect(form.getByRole("button",{name:"Create Job Issue",exact:true})).toBeEnabled();
      await capture({single:"2941:25994",batch:"2941:25125",stock:"2941:25943"}[kind]);
      await form.getByRole("button", {name:new RegExp("^" + title)}).click();
      const summary = page.getByRole("dialog", {name:"Production Order details",exact:true});
      await expect(summary.getByText(title,{exact:true})).toBeVisible();
      for (const source of plan.sourceAllocations || []) {
        await expect(summary.getByRole("link",{name:new RegExp(source.reference)})).toHaveAttribute("href", "/sales/orders?id=" + source.orderId + "&entity=" + branch);
      }
      await summary.getByRole("button",{name:"Close",exact:true}).click();
      await form.getByRole("button",{name:"Done",exact:true}).click();
      plans.push(plan.id);
    }
    assert.equal(new Set(plans).size, 3);
    assert.equal(await unitCount(), beforeStock);
    assert.deepEqual(errors,[]);
    await fs.writeFile(path.join(output,"captures.json"),JSON.stringify(captures,null,2));
    console.log("PASS signed-in production source selection, both original specifications and links, unchanged demand after cancel, single/batch/stock plans with their original allocations and zero stock movement, original Sales Orders and filtered worklist navigation.");
  } finally {
    await db.end();
    await browser.close();
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
