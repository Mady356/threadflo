/** Reconcile each source in its original unit, never against output units. */
export function closedSource(given:number,cameBack:unknown,unit:string) {
 const returned=typeof cameBack==='string'&&cameBack.trim()===''?NaN:Number(cameBack);
 if(!Number.isFinite(given)||given<0||!Number.isFinite(returned)||returned<0||returned>given)throw Error('Came back must be between zero and the quantity given.');
 if(Math.abs(returned*1000-Math.round(returned*1000))>1e-6)throw Error('Use no more than three decimal places.');
 if(!['m','mtr','metre','meter','kg','g','litre','l'].includes(unit.toLowerCase())&&!Number.isInteger(returned))throw Error('Pieces require whole quantities.');
 return {unused:returned,used:Math.round((given-returned)*1000)/1000,scrap:0};
}
