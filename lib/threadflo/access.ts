import type { OSAccess } from "@/components/os/useOSAccess";
export function canReadMaster(access:OSAccess,kind:string){
 if(["owner","admin","manager"].includes(access.role))return true;
 if(kind==="products"||kind==="items"||kind==="locations")return access.functionAccess.includes("view_product_passport");
 if(kind==="customers")return access.functionAccess.includes("sales_entry")||access.functionAccess.includes("view_analytics");
 if(kind==="suppliers")return access.functionAccess.includes("purchase_entry")||access.functionAccess.includes("view_analytics");
 if(kind==="karigars")return access.functionAccess.includes("job_issue")||access.functionAccess.includes("job_receive")||access.functionAccess.includes("view_analytics");
 return access.functionAccess.includes("manage_people");
}
