/** Alternate approved states, reached through the rendered app using fictional HTTP records. */
module.exports = async function ({page,expect,assert,id,goto,shot,chooseInline,chooseGst,contacts,customers,employees,seedProfile,seedRule,setPricingEligible,setDetailedAttributes}) {
  const heading=(name)=>page.getByRole('heading',{name,exact:true});
  const button=(name)=>page.getByRole('button',{name,exact:true});
  const S=async(node,title,ready)=>{await expect(heading(title)).toBeVisible();if(ready)await expect(ready).toBeVisible();await shot(`figma-${node.replace(':','-')}`,{node,heading:title,assertions:[`Visible heading: ${title}`,'State control/content asserted in more-parity-states.cjs']});};
  const back=async()=>button('Back').click();
  const openNew=async(route,title)=>{await goto(route);await button('+ New').click();const form=page.getByRole('dialog',{name:title,exact:true});await expect(form).toBeVisible();return form;};
  const closeForm=async(form)=>form.getByRole('button',{name:/Back from/}).click();

  let form;
  if(process.env.MORE_PARITY_START!=="contacts"){
  // Every inline business mode and expanded chooser is captured independently.
  const businessStates=[
    ['2701:8002','Not set',true,false,false,false,false],
    ['2701:8015','Not set',true,false,false,true,false],
    ['2701:8028','Not set',true,false,true,false,false],
    ['2701:8041','Not set',false,false,true,false,false],
    ['2702:8108','Not set',true,false,true,true,false],
    ['2706:8156','Not set',false,true,false,false,false],
    ['2706:8237','Not set',true,true,false,false,false],
    ['2706:8250','Not set',true,true,false,false,true],
    ['2706:8263','Registered',true,true,false,false,false],
    ['2706:8276','Unregistered',true,true,false,false,false],
    ['2706:8289','Registered',false,true,false,false,false],
    ['2706:8305','Not set',false,true,true,false,false],
    ['2706:8611','Unregistered',false,true,false,false,false],
    ['2706:8666','Not set',true,true,true,false,false],
    ['2706:8730','Registered',false,false,false,false,false],
    ['2706:8747','Unregistered',false,false,false,false,false],
    ['2706:8762','Registered',true,true,false,false,true],
    ['2706:8783','Unregistered',true,true,false,false,true],
    ['2706:8986','Registered',true,false,false,false,false],
    ['2706:8999','Unregistered',true,false,false,false,false],
  ];
  for(const [node,gst,edit,legal,north,godownOptions,gstOptions] of businessStates){
    seedProfile({businessName:'Fixture Studio',gstStatus:gst,gstin:gst==='Registered'?'27ABCDE1234F1Z5':'',defaultGodown:id(north&&!edit?8:7)});
    await goto('/more/settings/business');await expect(button('Edit')).toBeVisible();
    if(edit)await button('Edit').click();
    if(edit&&north){await chooseInline('Default godown','North Godown');await expect(button('Save changes')).toBeEnabled();}
    if(legal)await page.getByRole('button',{name:/Legal & tax details/}).click();
    if(godownOptions)await page.getByRole('combobox',{name:'Default godown',exact:true}).click();
    if(gstOptions)await page.getByRole('combobox',{name:'GST status',exact:true}).click();
    await S(node,'Business details',edit?button('Cancel'):button('Edit'));
    if(edit){await expect(button('Save changes')).toBeVisible();const rect=await button('Save changes').boundingBox();assert(rect.y+rect.height<=844,'Business save stays inside viewport');}
  }

  // Both naming groups, unchanged/changed drafts, review and saved versions.
  seedRule();await goto('/more/naming-logic');
  await page.getByRole('button',{name:/^Finished goods/}).click();await S('2713:8727','Codes & names',button('Edit rule'));
  await page.getByRole('button',{name:/^Purchased materials/}).click();await S('2713:8737','Codes & names',button('Edit rule'));
  await button('Edit rule').click();await S('2713:8807','Codes & names',page.getByRole('combobox',{name:'Part 1',exact:true}));await button('Cancel').click();
  await page.getByRole('button',{name:/^Finished goods/}).click();await button('Edit rule').click();
  await expect(button('Review new version')).toBeDisabled();await S('2713:8747','Codes & names',button('Review new version'));
  await page.getByRole('combobox',{name:'Separator',exact:true}).click();await S('2713:8757','Codes & names',page.getByRole('listbox',{name:'Separator',exact:true}).getByRole('option',{name:'Slash ( / )',exact:true}));
  await page.getByRole('listbox',{name:'Separator',exact:true}).getByRole('option',{name:'Slash ( / )',exact:true}).click();await expect(button('Review new version')).toBeEnabled();await S('2714:9016','Codes & names',button('Review new version'));
  await button('Review new version').click();await S('2713:8767','Codes & names',button('Save new version'));
  await button('Save new version').click();await expect(page.getByText('New version saved.',{exact:false})).toBeVisible();await S('2713:8777','Codes & names',button('Edit rule'));
  await page.getByRole('button',{name:/^Finished goods/}).click();await S('2715:30338','Codes & names',page.getByRole('button',{name:/^Find by code/}));
  await page.getByRole('button',{name:/^Finished goods/}).click();await button('Edit rule').click();await S('2715:30348','Codes & names',button('Cancel'));
  await page.getByRole('combobox',{name:'Separator',exact:true}).click();await S('2715:30368','Codes & names',page.getByRole('listbox',{name:'Separator',exact:true}).getByRole('option',{name:'Slash ( / )',exact:true}));
  await page.keyboard.press('Escape');await button('Cancel').click();await page.getByRole('button',{name:/^Find by code/}).click();await S('2713:8787','Codes & names',page.getByRole('textbox',{name:'Enter exact item code or alias'}));

  // Inline location and movement choosers retain the same route and exact scope.
  await goto('/more/locations');await chooseInline('Selected godown','Main Godown');
  await expect(page.getByText('Navy / M',{exact:true})).toBeVisible();await expect(page.getByText('4 pcs',{exact:true}).first()).toBeVisible();
  await page.getByRole('combobox',{name:'Selected godown',exact:true}).click();await S('2677:7570','Godowns',page.getByRole('option',{name:'North Godown',exact:true}));
  await page.getByRole('option',{name:'North Godown',exact:true}).click();await S('2677:7552','Godowns',page.getByText('No stock records at this godown',{exact:true}));
  await page.getByRole('combobox',{name:'Selected godown',exact:true}).click();await S('2677:7659','Godowns',page.getByRole('option',{name:'North Godown',exact:true}));
  await goto('/more/stock-movements');
  for(const [name,node,expanded] of [['All locations','2682:7739',true],['Main Godown','2682:7715',false],['Main Godown','2682:7751',true],['North Godown','2682:7727',false],['North Godown','2682:7763',true]]){
    await chooseInline('Filter location',name);
    await expect(name==='North Godown'?page.getByText('No matching stock movements.',{exact:true}):page.getByText('SI-1042 · Sale',{exact:true})).toBeVisible();
    if(expanded)await page.getByRole('combobox',{name:'Filter location',exact:true}).click();
    await S(node,'Stock movements',expanded?page.getByRole('option',{name,exact:true}):page.getByRole('combobox',{name:'Filter location',exact:true}));
    if(expanded)await page.keyboard.press('Escape');
  }

  // Prices are edited through the existing command and then read back on the parent.
  setPricingEligible(true);
  await goto(`/more/products/${id(12)}`);await page.getByRole('button',{name:/^Pricing & tax/}).click();await S('2598:5617','Pricing & tax',page.getByText('Default selling prices',{exact:true}));
  for(const [size,editNode,savedNode,value] of [['M','2598:5711','2598:5782','1100'],['L','2598:5841','2598:5889','1200']]){
    await page.getByRole('button',{name:new RegExp(`^Navy / ${size} CK18`)}).click();
    const form=page.getByRole('dialog',{name:'Edit default price',exact:true});await expect(form).toBeVisible();await form.getByLabel('New default price').fill(value);await form.getByLabel('New default price').blur();await expect(form.getByLabel('New default price')).toHaveValue(Number(value).toLocaleString('en-IN'));await S(editNode,'Edit default price',form.getByRole('button',{name:'Save default price',exact:true}));
    await form.getByRole('button',{name:'Save default price',exact:true}).click();await expect(form).toHaveCount(0);await expect(page.getByText(size==='M'?'₹1,100':'₹1,200',{exact:true})).toBeVisible();await S(savedNode,'Pricing & tax',page.getByText('Default selling prices',{exact:true}));
  }
  setPricingEligible(false);
  await goto(`/more/products/${id(12)}`);await page.getByRole('button',{name:/^Pricing & tax/}).click();await page.getByRole('button',{name:/^Navy \/ M CK18/}).click();
  const protectedPrice=page.getByRole('dialog',{name:'Edit default price',exact:true});await expect(protectedPrice.getByRole('button',{name:'Save default price',exact:true})).toBeDisabled();await shot('price-existing-stock-protected',{node:'2598:5711',heading:'Edit default price'});await protectedPrice.getByRole('button',{name:'Close',exact:true}).click();
  await goto(`/more/products/${id(12)}?section=stock`);await S('2611:5789','Stock & movements',page.getByText('By variant',{exact:true}));
  await goto(`/more/products/${id(13)}?section=stock`);await S('2613:5819','Stock & movements',page.getByText('By location',{exact:true}));
  setDetailedAttributes(true);
  await goto(`/more/products/${id(12)}`);
  const extraction = page.getByRole('complementary', { name: 'Visual extraction' });
  await expect(extraction.getByLabel('#39482b')).toBeVisible();
  await expect(extraction.getByRole('img', { name: 'Motif crop' })).toHaveAttribute('viewBox', '180 414 36 43');
  await expect(extraction.getByRole('img', { name: 'Border crop' })).toHaveAttribute('viewBox', '153 413 236 15');
  for (const source of await extraction.locator('svg image').all()) {
    const url = await source.getAttribute('href');
    assert(url.includes('/passport/photo/set_photo?') && url.endsWith('view=oriented_source'));
    const size = await page.evaluate(async src => { const image = new Image(); image.src = src; await image.decode(); return [image.naturalWidth, image.naturalHeight]; }, url);
    assert.deepEqual(size, [486,586]);
  }
  const about = page.getByText('About this design',{exact:true});
  await S('2585:5522','Item details',about);
  await about.click();
  await expect(page.getByText('Fabric', {exact:true})).toBeVisible();
  setDetailedAttributes(false);

  // Employee create, saved detail, edit and updated directory states.
  form=await openNew('/more/staff','New employee');await form.getByLabel('Name',{exact:true}).fill('Arjun Fixture');await form.getByLabel('Work role',{exact:true}).fill('Sales associate');await S('2639:6162','New employee',form.getByRole('button',{name:'Save employee',exact:true}));
  await form.getByRole('button',{name:'Save employee',exact:true}).click();await S('2639:6189','Employee details',page.getByRole('heading',{name:'Arjun Fixture',exact:true}));
  await button('Edit employee').click();await S('2639:6341','Edit employee',page.getByLabel('Name',{exact:true}));await page.getByRole('button',{name:'Back from employee form',exact:true}).click();
  await page.getByRole('button',{name:'Back to employees',exact:true}).click();await S('2639:6399','Employees',page.getByText('Arjun Fixture',{exact:true}));
  await page.getByText('Fixture employee',{exact:true}).click();await button('Edit employee').click();await page.getByLabel('Phone (optional)',{exact:true}).fill('9000006602');await S('2639:6175','Edit employee',page.getByLabel('Name',{exact:true}));await page.getByRole('button',{name:/Save changes|Save employee/}).click();await S('2639:6201','Employee details',page.getByText('•••• 6602',{exact:true}));
  await button('Edit employee').click();
  await expect(page.getByLabel('Phone (optional)', {exact:true})).toHaveValue('9000006602');
  await button('Back from employee form').click();


  }
  // Worker work-type sheets and duplicate review use persisted contact identities.
  form=await openNew('/more/karigars','New job worker');await form.getByLabel('Worker name *',{exact:true}).fill('Saira Fixture');await form.getByLabel('Phone (optional)',{exact:true}).fill('9000008801');await form.getByLabel('Type',{exact:true}).selectOption('Workshop');
  await form.getByRole('button',{name:'Work types',exact:true}).click();let sheet=page.getByRole('dialog',{name:'Work types',exact:true});await sheet.getByLabel('Embroidery',{exact:true}).check();await S('2649:6494','Work types',sheet.getByRole('button',{name:'Apply',exact:true}));await sheet.getByRole('button',{name:'Apply',exact:true}).click();await S('2649:6482','New job worker',form.getByRole('button',{name:'Save worker',exact:true}));await form.getByRole('button',{name:'Save worker',exact:true}).click();await S('2649:6518','Job worker details',page.getByRole('link',{name:'Call Saira Fixture',exact:true}));
  await expect(page.getByText('•••• 8801',{exact:true})).toBeVisible();
  await expect(page.locator('.more-fact').filter({has:page.getByText('Work types',{exact:true})})).toContainText('Embroidery');
  const saira=contacts.find(row=>row.name==='Saira Fixture');assert(saira?.id);
  await button('Edit').click();await S('2650:6760','Edit job worker',page.getByLabel('Worker name *',{exact:true}));await page.getByRole('button',{name:'Back from contact editor',exact:true}).click();
  await goto('/more/karigars');await S('2649:6555','Job workers',page.getByText('Saira Fixture',{exact:true}));
  await page.getByRole('link',{name:/Saira Fixture/}).click();
  await expect(heading('Worker details')).toBeVisible();
  await expect(page.getByText('No work assigned',{exact:true})).toBeVisible();
  form=await openNew('/more/karigars','New job worker');await form.getByLabel('Worker name *',{exact:true}).fill('Saira Fixture');await form.getByLabel('Phone (optional)',{exact:true}).fill('9000008801');await form.getByLabel('Type',{exact:true}).selectOption('Workshop');await form.getByRole('button',{name:'Work types',exact:true}).click();sheet=page.getByRole('dialog',{name:'Work types',exact:true});await sheet.getByLabel('Embroidery',{exact:true}).check();await sheet.getByRole('button',{name:'Apply',exact:true}).click();await S('2649:6581','New job worker',form.getByRole('button',{name:'Save worker',exact:true}));await form.getByRole('button',{name:'Save worker',exact:true}).click();await S('2649:6506','Existing job worker',form.getByRole('link',{name:'Open worker',exact:true}));await closeForm(form);await closeForm(form);
  await goto(`/more/parties/${id(61)}`);await button('Edit').click();form=page.getByRole('dialog',{name:'Edit job worker',exact:true});await form.getByRole('button',{name:'Work types',exact:true}).click();sheet=page.getByRole('dialog',{name:'Work types',exact:true});await sheet.getByLabel('Embroidery',{exact:true}).uncheck();await sheet.getByLabel('Stitching',{exact:true}).check();await sheet.getByLabel('Finishing',{exact:true}).check();await S('2649:6568','Work types',sheet.getByRole('button',{name:'Apply',exact:true}));await sheet.getByRole('button',{name:'Apply',exact:true}).click();await form.getByLabel('Contact note (optional)',{exact:true}).fill('Call before sending work');await S('2649:6529','Edit job worker',form.getByRole('button',{name:'Save changes',exact:true}));await form.getByRole('button',{name:'Save changes',exact:true}).click();await S('2649:6542','Job worker details',page.getByText('Call before sending work',{exact:true}));

  // Supplier base, all three GST states, duplicate and saved-record variants.
  form=await openNew('/more/suppliers','New supplier');await form.getByLabel('Phone (optional)',{exact:true}).fill('9000000498');await form.getByLabel('State',{exact:true}).selectOption('27');await form.getByLabel('Business name *',{exact:true}).focus();await form.getByLabel('Phone (optional)',{exact:true}).focus();await S('2663:7086','New supplier',form.getByRole('button',{name:'Save supplier',exact:true}));await expect(form.getByRole('button',{name:'Save supplier',exact:true})).toBeDisabled();
  await form.getByLabel('Business name *',{exact:true}).fill('Riya Fixture');await form.getByLabel('Phone (optional)',{exact:true}).fill('9000000498');await form.getByLabel('State',{exact:true}).selectOption('27');await S('2663:6976','New supplier',form.getByRole('button',{name:'GST status',exact:true}));
  await form.getByRole('button',{name:'GST status',exact:true}).click();sheet=page.getByRole('dialog',{name:'GST registration',exact:true});await S('2663:6988','GST registration',sheet.getByRole('button',{name:/^Registered /}));await sheet.getByRole('button',{name:/^Registered /}).click();await form.getByLabel('GSTIN *',{exact:true}).fill('27ABCDE1234F1Z5');await S('2663:7000','New supplier',form.getByLabel('GSTIN *',{exact:true}));await form.getByRole('button',{name:'Save supplier',exact:true}).click();
  await S('2663:7098','Supplier details',page.getByText('On file · Not verified',{exact:true}));const riya=contacts.find(row=>row.name==='Riya Fixture');assert(riya?.id);
  await button('Edit').click();form=page.getByRole('dialog',{name:'Edit supplier',exact:true});await S('2667:7480','Edit supplier',form.getByLabel('Replace GSTIN (optional)',{exact:true}));await chooseGst(form,'Unregistered');await S('2667:7493','Edit supplier',form.getByRole('button',{name:'GST status',exact:true}));await form.getByRole('button',{name:'Save changes',exact:true}).click();await S('2664:7318','Supplier details',page.getByText('Unregistered',{exact:true}));
  form=await openNew('/more/suppliers','New supplier');await form.getByLabel('Business name *',{exact:true}).fill('Riya Plain Fixture');await form.getByLabel('Phone (optional)',{exact:true}).fill('9000000499');await form.getByLabel('State',{exact:true}).selectOption('27');await form.getByRole('button',{name:'Save supplier',exact:true}).click();await S('2663:7012','Supplier details',page.locator('.more-fact').filter({has:page.getByText('GST registration',{exact:true})}).getByText('Not set',{exact:true}));await button('Edit').click();form=page.getByRole('dialog',{name:'Edit supplier',exact:true});await S('2663:7109','Edit supplier',form.getByRole('button',{name:'GST status',exact:true}));await closeForm(form);
  await goto('/more/suppliers');await S('2663:7023','Suppliers',page.getByText('Riya Fixture',{exact:true}));
  form=await openNew('/more/suppliers','New supplier');await form.getByLabel('Business name *',{exact:true}).fill('Riya Fixture');await form.getByLabel('Phone (optional)',{exact:true}).fill('9000000498');await chooseGst(form,'Unregistered');await S('2664:7306','New supplier',form.getByRole('button',{name:'GST status',exact:true}));await S('2663:7062','New supplier',form.getByRole('button',{name:'Save supplier',exact:true}));await form.getByRole('button',{name:'Save supplier',exact:true}).click();await S('2663:7074','Check existing supplier',form.getByRole('link',{name:'Open supplier',exact:true}));await closeForm(form);await closeForm(form);
  contacts[0].metadata={...contacts[0].metadata,gstRegistration:'Registered',stateCode:'27'};contacts[0].gstin='27ABCDE1234F1Z5';await goto(`/more/parties/${id(60)}`);await button('Edit').click();form=page.getByRole('dialog',{name:'Edit supplier',exact:true});await form.getByLabel('Contact note (optional)',{exact:true}).fill('Call before dispatch');await S('2663:7036','Edit supplier',form.getByLabel('Business name *',{exact:true}));await form.getByRole('button',{name:'Save changes',exact:true}).click();await S('2663:7048','Supplier details',page.getByText('Call before dispatch',{exact:true}));
  contacts.push({...contacts[0],id:id(160),name:'Demo Fixture Weaves',metadata:{gstRegistration:'Unregistered'},gstin:''},{...contacts[0],id:id(161),name:'Sona Fixture',metadata:{},gstin:''});
  await goto(`/more/parties/${id(160)}`);await S('2658:6889','Supplier details',page.getByText('Unregistered',{exact:true}));await goto(`/more/parties/${id(161)}`);await S('2658:6899','Supplier details',page.locator('.more-fact').filter({has:page.getByText('GST registration',{exact:true})}).getByText('Not set',{exact:true}));
  await goto(`/more/parties/${id(60)}?view=purchases`);await S('2658:6859','Purchases',page.getByText('PUR-1042',{exact:false}).first());

  // Customer phone collision, tax expansion, saved identity and shared edit.
  customers[0].phone='9000006641';form=await openNew('/more/customers','New customer');await form.getByLabel('Name',{exact:true}).fill('Nisha Fixture');await form.getByLabel('Phone (optional)',{exact:true}).fill('9000008850');await S('2623:5910','New customer',form.getByRole('button',{name:'Save customer',exact:true}));await form.getByText('Tax details (optional)',{exact:true}).click();await S('2624:5988','New customer',form.getByLabel('GSTIN (optional)',{exact:true}));await form.getByText('Tax details (optional)',{exact:true}).click();await form.getByLabel('Phone (optional)',{exact:true}).fill('9000006641');await expect(form.getByText('Matching customer found',{exact:true})).toBeVisible();await S('2623:5922','New customer',form.getByRole('button',{name:'Change phone number',exact:true}));await form.getByLabel('Phone (optional)',{exact:true}).fill('9000008850');await expect(form.getByText('Matching customer found',{exact:true})).toHaveCount(0);await form.getByRole('button',{name:'Save customer',exact:true}).click();await S('2623:5934','Customer details',page.getByText('Customer added',{exact:true}));await button('Edit').click();form=page.getByRole('dialog',{name:'Edit customer',exact:true});await S('2625:6022','Edit customer',form.getByLabel('Name',{exact:true}));await form.getByLabel('Contact note (optional)',{exact:true}).fill('Saved customer note');await form.getByRole('button',{name:'Save changes',exact:true}).click();await S('2625:6089','Customer details',page.getByText('Saved customer note',{exact:true}));
  await goto(`/more/customers/${id(62)}/account`);await S('2619:5919','Customer account',page.getByText('Refund due · ₹1,050',{exact:true}));

  // Critical corrected screens stay usable at the requested narrower/wider widths.
  for(const width of [320,360,412,768,1280]){
    await page.setViewportSize({width,height:844});
    for(const [route,title,node] of [[`/more/products/${id(10)}`,'Variant details','2588:5538'],['/more/production','Production records','2574:5427'],['/more/settings/business','Business details','2701:8002']]){
      await goto(route);await expect(heading(title)).toBeVisible();if(title==='Business details')await button('Edit').click();
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${title} fits ${width}`);
      await shot(`responsive-${node.replace(':','-')}-${width}`,{node,heading:title});
    }
  }
  await page.setViewportSize({width:390,height:844});
  await goto('/more/settings/business');await button('Edit').click();await page.getByLabel('Business name',{exact:true}).focus();await page.setViewportSize({width:390,height:500});await expect(button('Save changes')).toBeVisible();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));const saveRect=await button('Save changes').boundingBox();assert(saveRect.y>=0 && saveRect.y+saveRect.height<=500,'Save remains reachable in a reduced viewport while a field is focused');await shot('business-reduced-viewport',{node:'2701:8002',heading:'Business details'});await page.setViewportSize({width:390,height:844});
};
