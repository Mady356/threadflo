import { CAP_V0 } from "./cap";
import { ProtocolRegistry } from "./protocol";
import { SAREE_V1 } from "./saree";
import { CAP_V1, CAP_V11 } from "./taxonomy";

export * from "./protocol";
export { CAP_V0, CAP_V1, CAP_V11, SAREE_V1 };

/** Built-in protocols. Database rows (see the draft SQL) will mirror these; adding a category adds an entry, not a branch. */
export const protocols = new ProtocolRegistry().register(SAREE_V1).register(CAP_V0).register(CAP_V1).register(CAP_V11);
