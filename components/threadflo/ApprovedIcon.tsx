/** Original exported Figma assets, retained at their native dimensions. */
export function ApprovedIcon({name,active=false}:{name:'purchase'|'production'|'sales'|'more'|'search'|'scan';active?:boolean}) {
  const selected=active&&!['search','scan'].includes(name);
  return <img className={`tf-approved-icon tf-approved-icon-${name}`} src={`/approved/icons/${name}${selected?'-active':''}.svg`} width={name==='scan'?22:name==='search'?19:20} height={name==='scan'?22:name==='search'?19:20} alt="" aria-hidden="true"/>;
}
