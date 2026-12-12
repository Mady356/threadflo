import { BudgetClassificationStore } from "../../lib/vision/category/classification-budget-store";
const [file, epoch, key] = process.argv.slice(2);
const s = new BudgetClassificationStore(file, epoch, 0.01102, 10);
s.reserve({
  key,
  status: "intent",
  startedAt: new Date().toISOString(),
  modelRequested: "jev-1.14.0",
  request: {
    endpoint: "test",
    preprocessing: "test",
    questions: {},
    images: [],
  },
})
  .then((r) => {
    console.log(r ? "reserved" : "duplicate");
    s.close();
  })
  .catch((e) => {
    console.log(e.message);
    s.close();
  });
