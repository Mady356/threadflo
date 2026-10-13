import { Check, Circle, LoaderCircle } from 'lucide-react';

export function ReadingProgress({ uploaded = false, stage = '', paused = false }: { uploaded?: boolean; stage?: string; paused?: boolean }) {
  // Only advance on real server evidence; never simulate extraction progress.
  const checking = uploaded && /validat|reconcil|normaliz|total/i.test(stage);
  const active = checking ? 2 : 1;
  return <ol className="pe-reading-steps" aria-label="Invoice progress">
    {['Invoice captured', uploaded ? 'Reading supplier and items' : 'Saving invoice for reading', 'Checking totals', 'Matching your items', 'Ready for colour photos'].map((label,index)=><li key={index} className={index<active?'done':index===active?'current':''} aria-current={index===active?'step':undefined}>
      {index<active?<Check size={18}/>:index===active&&!paused?<LoaderCircle size={18} className="pe-spin"/>:<Circle size={18}/>}<span>{label}{index===active&&paused?' · paused':''}</span>
    </li>)}
  </ol>;
}
