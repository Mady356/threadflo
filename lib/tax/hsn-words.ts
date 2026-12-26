/** What the first four digits of an HSN code cover, shortened from the headings of the customs tariff.
 * Only shown beside a typed code, so a person notices a wrong one. Nothing is ever chosen from this list. */
const HEADINGS: Record<string, string> = {
  4202: "Bags, purses, wallets and suitcases",
  5007: "Silk cloth, with silk sarees", 5111: "Carded wool cloth", 5112: "Combed wool cloth",
  5208: "Cotton cloth up to 200 g a square metre, with cotton sarees", 5209: "Cotton cloth above 200 g a square metre", 5210: "Mixed cotton cloth up to 200 g a square metre", 5211: "Mixed cotton cloth above 200 g a square metre", 5212: "Other cotton cloth",
  5309: "Linen cloth", 5310: "Jute cloth", 5407: "Cloth of synthetic filament, such as polyester georgette", 5408: "Cloth of artificial filament, such as viscose",
  5512: "Cloth of synthetic staple fibre", 5513: "Synthetic staple cloth mixed with cotton, up to 170 g", 5514: "Synthetic staple cloth mixed with cotton, above 170 g", 5515: "Other cloth of synthetic staple fibre", 5516: "Cloth of artificial staple fibre, such as viscose",
  5801: "Velvet and chenille cloth", 5804: "Net and lace", 5806: "Narrow cloth and tapes", 5808: "Braids, trimmings and tassels", 5809: "Cloth woven with metal thread", 5810: "Embroidery by the piece, in strips or motifs", 6006: "Other knitted cloth",
  6101: "Men's coats and jackets", 6102: "Women's coats and jackets", 6103: "Men's suits, jackets and trousers", 6104: "Women's suits, jackets, dresses, skirts and trousers", 6105: "Men's shirts", 6106: "Women's blouses and shirts", 6107: "Men's underwear and nightwear", 6108: "Women's underwear and nightwear", 6109: "T-shirts and vests", 6110: "Sweaters, cardigans and waistcoats", 6111: "Babies' clothes", 6114: "Other clothes", 6115: "Tights, stockings and socks", 6117: "Shawls, scarves and other accessories",
  6201: "Men's coats and jackets", 6202: "Women's coats and jackets", 6203: "Men's suits, jackets and trousers", 6204: "Women's suits, jackets, dresses, skirts and trousers", 6205: "Men's shirts", 6206: "Women's blouses and shirts", 6207: "Men's underwear and nightwear", 6208: "Women's slips, petticoats and nightwear", 6209: "Babies' clothes", 6211: "Other clothes, and sports and swimwear", 6212: "Bras, corsets and braces", 6213: "Handkerchiefs", 6214: "Shawls, scarves, stoles and veils", 6215: "Ties", 6217: "Other accessories, and parts of clothes",
  6301: "Blankets", 6302: "Bed, table and bath linen", 6303: "Curtains and blinds", 6304: "Other furnishings, such as bedspreads", 6307: "Other made-up articles",
  6401: "Waterproof shoes", 6402: "Shoes with rubber or plastic uppers", 6403: "Shoes with leather uppers", 6404: "Shoes with cloth uppers", 6405: "Other shoes", 6406: "Parts of shoes",
  6504: "Plaited hats", 6505: "Knitted or cloth hats", 7113: "Gold, silver and platinum jewellery", 7117: "Imitation jewellery",
};
/** "Women's suits, jackets, dresses, skirts and trousers. Not knitted: knitted clothes start with 61." */
export function hsnWords(hsn: string) {
  const heading = /^\d{4}/.test(hsn) ? HEADINGS[hsn.slice(0, 4)] : undefined;
  if (hsn.startsWith("61")) return `${heading || "Clothes"}. Knitted: other clothes start with 62.`;
  if (hsn.startsWith("62")) return `${heading || "Clothes"}. Not knitted: knitted clothes start with 61.`;
  return heading ? `${heading}.` : "";
}
