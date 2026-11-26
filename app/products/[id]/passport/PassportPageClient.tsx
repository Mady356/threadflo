'use client';
import SharedPassport from '@/components/passport/SharedPassport';
import {useAuth} from '@/lib/auth';
export default function PassportPageClient({id}:{id:string}){const auth=useAuth();return <SharedPassport key={`${auth.user?.id}:${auth.user?.businessId}:${id}`} productId={id}/>;}
