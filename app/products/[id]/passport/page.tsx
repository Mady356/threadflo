'use client';
import {use} from 'react';
import SharedPassport from '@/components/passport/SharedPassport';
import {useAuth} from '@/lib/auth';
export default function PassportPage({params}:{params:Promise<{id:string}>}){const {id}=use(params),auth=useAuth();return <SharedPassport key={`${auth.user?.id}:${auth.user?.businessId}:${id}`} productId={id}/>;}
