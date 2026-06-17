import { getOCRProviderStatus } from "../lib/server/ocr-service";

const status = getOCRProviderStatus();
console.log(JSON.stringify({ ocr: status, endpoints: ["/api/ocr", "/api/ocr/invoice", "/api/ocr/product-photo", "/api/ocr/document", "/api/ocr/status"] }, null, 2));
process.exit(status.configured ? 0 : 0);
