import {getAppEnvironment} from './environment';
import {capScopeId} from './cap-match-scope';

export const CLASSIFICATION_LANE = 'cap-attributes-v1';
export const CLASSIFICATION_FIELDS = new Set(['cap.colour.primary', 'cap.visor.shape']);

export function classificationScope() {
 const businessId=process.env.THREADFLO_CLASSIFICATION_BUSINESS_ID;
 const entityId=process.env.THREADFLO_CLASSIFICATION_ENTITY_ID;
 if(getAppEnvironment()!=='staging'||process.env.THREADFLO_PRODUCT_CLASSIFICATION!=='1'||!businessId||!entityId)return null;
 return {businessId,entityId,heartbeatScope:capScopeId(businessId,entityId)};
}

export function classificationLaneEnabled(businessId:string,entityId:string,category:unknown){
 const scope=classificationScope();
 return scope?.businessId===businessId&&scope.entityId===entityId&&category==='cap';
}
