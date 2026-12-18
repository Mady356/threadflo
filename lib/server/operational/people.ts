import type {OperationalActor} from './authz';
import {createSupabaseAdminClient} from '@/lib/supabase/admin';
import {paged} from './paged-read';

const PEOPLE_LIMIT=20000;
import type {TemporaryLocalData} from '@/services/data/temporaryLocalDataStore';

/** Names come only from this business's records; staff cannot enumerate colleagues. */
export async function loadBusinessPeople(db: ReturnType<typeof createSupabaseAdminClient>, actor: OperationalActor): Promise<Pick<TemporaryLocalData,'users'|'personProfiles'|'activeUserId'|'entityAccess'>> {
  const manage=['owner','admin','manager'].includes(actor.role);
  // PostgREST answers at most max_rows (1,000) per request, so a single
  // .limit(2000) silently stopped at 1,000 people. Page with an exact count.
  const userRows=(from:number,to:number,count:boolean)=>{let q=db.from('user_profiles').select('user_id,full_name,role,created_at',count?{count:'exact'}:undefined).eq('business_id',actor.businessId);if(!manage)q=q.eq('user_id',actor.userId);return q.order('user_id').range(from,to);};
  const peopleRows=(from:number,to:number,count:boolean)=>{let q=db.from('person_profiles').select('id,linked_user_id,linked_external_party_id,business_group_id,name,role_label,role_category,entity_id,status,access_level,created_at,updated_at',count?{count:'exact'}:undefined).eq('business_group_id',actor.businessGroupId);if(!manage)q=q.eq('linked_user_id',actor.userId);return q.order('id').range(from,to);};
  const [u,p,g]=await Promise.all([paged('db_user_profiles',userRows,PEOPLE_LIMIT),paged('db_person_profiles',peopleRows,PEOPLE_LIMIT),db.from('entity_access').select('id,user_id,company_entity_id,permissions').eq('user_id',actor.userId)]);
  if(u.error||p.error||g.error)throw Error('Business people unavailable');
  if(u.truncated||p.truncated)throw Error('Business people directory requires paging');
  return {users:Array.from(new Map([...(p.data || []).filter(row=>row.linked_user_id).map(row=>[row.linked_user_id,{id:row.linked_user_id,name:row.name,role:row.role_label,phone:'',email:'',default_company_entity_id:row.entity_id || '',created_at:row.created_at}] as const),...(u.data || []).map(row=>[row.user_id,{id:row.user_id,name:row.full_name,role:row.role,phone:'',email:'',default_company_entity_id:(p.data || []).find(person=>person.linked_user_id===row.user_id)?.entity_id || '',created_at:row.created_at}] as const)]).values()),personProfiles:p.data || [],entityAccess:g.data || [],activeUserId:actor.userId} as Pick<TemporaryLocalData,'users'|'personProfiles'|'activeUserId'|'entityAccess'>;
}
