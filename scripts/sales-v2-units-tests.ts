import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import { salesUnitKind } from "../lib/threadflo/sales-units";
async function main() {
 const db = await salesV2FinancialFixture();
 try {
  await db.exec(`create table unit_invoice_probe(source_snapshot jsonb,quantity numeric);create trigger unit_invoice_probe before insert on unit_invoice_probe for each row execute function sales_v2_order_invoice_whole_pieces();
   create table unit_match_probe(source_snapshot jsonb,purchase_line_id uuid);create trigger unit_match_probe before insert on unit_match_probe for each row execute function sales_v2_source_match_unit();`);
  const purchase = (await db.query<any>("insert into purchase_line_items(id,unit) values(gen_random_uuid(),'pcs') returning id")).rows[0].id;
  const discrete = ["pcs","pc","piece","pieces","no","nos","nos.","set","sets","service"],
   continuous = ["m","mtr","metre","meter","kg","g","l","litre","mm","cm","inch","yard"];
  for (const [units, kind] of [[discrete,"discrete"],[continuous,"continuous"]] as const) {
   for (const unit of units) for (const value of [unit,` ${unit.toUpperCase()} `]) {
    assert.equal(salesUnitKind(value),kind);
    assert.equal((await db.query<any>("select sales_v2_unit_kind($1) kind",[value])).rows[0].kind,kind);
    await db.query("insert into unit_invoice_probe values($1,1)",[{unit:value}]);
    const demand = {id:randomUUID(),entity:id(3),revision:0,status:"open",customer:{id:id(200)},neededBy:"",lines:[{id:randomUUID(),kind:"custom",name:"Measured request",code:"REF",colour:"",quantity:0.5,unit:value,estimatedRate:100,fulfilment:"Source",instructions:"",instructionVersion:1,invoiced:0,cancelled:0}]};
    const saved = db.query("select sales_order_command($1,$2,$3,$4,$5,'save',$6)",[id(1),id(2),id(9),id(3),randomUUID(),demand]);
    if(kind==="discrete") await assert.rejects(saved,/whole_order_pieces_required/);else await saved;

    const fractional = db.query("insert into unit_invoice_probe values($1,0.5)",[{unit:value}]);
    if(kind==="discrete") await assert.rejects(fractional,/whole_order_pieces_required/);else await fractional;
    await db.query("update purchase_line_items set unit=$1 where id=$2",[value,purchase]);
    await db.query("insert into unit_match_probe values($1,$2)",[{unit:value},purchase]);
   }
  }
  for (const unit of [null,"","   ","unknown","yd","litres"]) {
   assert.equal(salesUnitKind(unit),null);
   for(const quantity of [1,0.5]) await assert.rejects(db.query("insert into unit_invoice_probe values($1,$2)",[{unit},quantity]),/order_unit_unclassified/);
   await db.query("update purchase_line_items set unit='pcs' where id=$1",[purchase]);
   await assert.rejects(db.query("insert into unit_match_probe values($1,$2)",[{unit},purchase]),/order_unit_unclassified/);
   await db.query("update purchase_line_items set unit=$1 where id=$2",[unit,purchase]);
   await assert.rejects(db.query("insert into unit_match_probe values($1,$2)",[{unit:"pcs"},purchase]),/order_unit_unclassified/);
  }
  for(const [ordered,received] of [["pcs","m"],["kg","g"],["m","yard"],["l","litre"],["set","pcs"],["cm","mm"]]) {
   await db.query("update purchase_line_items set unit=$1 where id=$2",[received,purchase]);
   await assert.rejects(db.query("insert into unit_match_probe values($1,$2)",[{unit:ordered},purchase]),/order_match_unit_changed/);
  }
  for(const [ordered,received] of [["pcs","PIECES"],["m"," MTR "]]) {
   await db.query("update purchase_line_items set unit=$1 where id=$2",[received,purchase]);
   await db.query("insert into unit_match_probe values($1,$2)",[{unit:ordered},purchase]);
  }
  console.log("PASS Sales V2 unit vocabulary: 10 discrete and 12 continuous tokens, uppercase/whitespace, integer/fractional quantities, null/empty/unknown fail closed, source families retain identity without conversion.");
 } finally {await db.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
