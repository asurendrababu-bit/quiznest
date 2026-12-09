import {useRef} from 'react';
import type React from 'react';

// Drag-to-dismiss for a bottom sheet, ported from HMS (components/useBottomSheetDrag.ts).
// The sheet follows the finger on the handle; past 80px it slides out and closes, otherwise it snaps back.

export type BottomSheetHandleProps={
 onPointerDown:(e:React.PointerEvent)=>void;
 onPointerMove:(e:React.PointerEvent)=>void;
 onPointerUp:(e:React.PointerEvent)=>void;
 onPointerCancel:(e:React.PointerEvent)=>void;
 style:React.CSSProperties;
};

export function useBottomSheetDrag({onClose,onDragMove}:{onClose:()=>void;onDragMove?:(dy:number)=>void}){
 const sheetRef=useRef<HTMLDivElement|null>(null);
 const backdropRef=useRef<HTMLDivElement|null>(null);
 // Latest callbacks, so the handle props below can be created once.
 const onCloseRef=useRef(onClose),onDragMoveRef=useRef(onDragMove);
 onCloseRef.current=onClose;onDragMoveRef.current=onDragMove;
 const drag=useRef({active:false,startY:0,lastY:0});
 const settle=(transform:string,opacity:string,sheetTransition:string,backdropTransition:string)=>{
  if(sheetRef.current){sheetRef.current.style.transition=sheetTransition;sheetRef.current.style.transform=transform;}
  if(backdropRef.current){backdropRef.current.style.transition=backdropTransition;backdropRef.current.style.opacity=opacity;}
 };
 const handleProps=useRef<BottomSheetHandleProps>({
  onPointerDown(e){
   drag.current={active:true,startY:e.clientY,lastY:e.clientY};
   // Capture keeps pointermove firing even if the finger leaves the handle.
   (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
   // Safari ignores style.transform while a fill-mode animation is applied, so drop it before dragging.
   if(sheetRef.current){sheetRef.current.style.animation='none';sheetRef.current.style.transition='none';}
  },
  onPointerMove(e){
   if(!drag.current.active)return;
   drag.current.lastY=e.clientY;const delta=Math.max(0,e.clientY-drag.current.startY);
   if(sheetRef.current)sheetRef.current.style.transform=`translateY(${delta}px)`;
   if(backdropRef.current)backdropRef.current.style.opacity=String(Math.max(0,1-delta/260));
   onDragMoveRef.current?.(delta);
  },
  onPointerUp(){
   if(!drag.current.active)return;
   drag.current.active=false;const delta=Math.max(0,drag.current.lastY-drag.current.startY);
   if(delta>80){settle('translateY(110%)','0','transform .28s cubic-bezier(.32,0,.67,0)','opacity .28s ease');setTimeout(()=>onCloseRef.current(),260);}
   else settle('translateY(0)','1','transform .35s cubic-bezier(.16,1,.3,1)','opacity .2s ease');
   onDragMoveRef.current?.(0);
  },
  onPointerCancel(){
   // The OS interrupted the gesture (an incoming call, for example): snap back.
   drag.current.active=false;settle('translateY(0)','1','transform .35s cubic-bezier(.16,1,.3,1)','opacity .2s ease');onDragMoveRef.current?.(0);
  },
  style:{touchAction:'none',cursor:'grab',userSelect:'none'},
 }).current;
 return {sheetRef,backdropRef,handleProps};
}
