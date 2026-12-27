import { createContext, useContext, useEffect, useId, useLayoutEffect, type Dispatch, type SetStateAction } from 'react';
import { Btn, pushEscapeLayer } from './ui';

// The host owns this strip. No iframe messages, new grants or second conversation.
export const SceneDialogue = createContext<{owner:string; set:Dispatch<SetStateAction<string>>} | null>(null);

export function SceneDialogueButton() {
  const id = useId();
  const state = useContext(SceneDialogue);
  const set = state?.set;
  const showing = state?.owner === id;
  useLayoutEffect(()=>()=>set?.(old=>old===id?'':old),[id,set]);
  useEffect(()=>{
    if (showing && set) return pushEscapeLayer(()=>set(''));
  },[showing,set]);
  if (!set) return null;
  return <Btn label="Dialogue over app" active={showing} icon="MessageCircle" cls="vaultFsBtn"
    run={()=>set(showing?'':id)}/>;
}
