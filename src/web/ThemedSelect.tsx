import {useEffect,useId,useLayoutEffect,useRef,useState,type KeyboardEvent,type MouseEvent,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {useBottomSheetDrag} from './useBottomSheetDrag';

/**
 * Themed select, ported from HMS (components/ThemedSelect.tsx): a button trigger that opens a popover list on
 * desktop and a draggable bottom sheet on phones, with optional search. Same props as HMS, plus `name`.
 *
 * Changes for QuizNest:
 * - The list opens in the browser's top layer (Popover API), so it shows above modal dialogs, sticky bars and
 *   panels that clip overflow, and stays usable inside a modal. Older browsers get a portal instead.
 * - Keyboard support follows the ARIA select-only combobox pattern: arrows, Home/End, Page Up/Down, Enter or
 *   Space to choose, Escape to close (without closing a surrounding dialog), and type-ahead.
 * - A wrapping <label> names it when no `ariaLabel` is given; `name` submits the value with a form.
 * - Colours come from the theme tokens, so the light and dark themes both match.
 * - A scroll closes the list only if it moved the trigger. Any scroll is not enough: a scroll that ended just before
 *   the list opened, such as bringing the trigger into view to click it, reports its event a frame later.
 */
export type SelectOption={label:string;value:string|number};
type Props={
 value:string|number|'';onChange:(value:string)=>void;options:SelectOption[];placeholder?:string;disabled?:boolean;className?:string;
 leftIcon?:ReactNode;ariaLabel?:string;searchable?:boolean;maxVisible?:number;compact?:boolean;name?:string;
};
type DropPos={top?:number;bottom?:number;left:number;width:number;openUp:boolean};
type Row={label:string;value:string;placeholder?:boolean};

const MOBILE_QUERY='(max-width: 639px)',ROW_HEIGHT=48,LIST_MAX=280,SEARCH_HEIGHT=52;
const topLayer=typeof HTMLElement!=='undefined'&&'showPopover' in HTMLElement.prototype;

function Svg({size=16,children}:{size?:number;children:ReactNode}){return <svg viewBox="0 0 24 24" style={{width:size,height:size}} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;}
const Chevron=()=><Svg><path d="m6 9 6 6 6-6"/></Svg>;
const Check=({size=16}:{size?:number})=><Svg size={size}><path d="M20 6 9 17l-5-5"/></Svg>;
const SearchIcon=({size=14}:{size?:number})=><Svg size={size}><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></Svg>;
const Close=({size=14}:{size?:number})=><Svg size={size}><path d="M18 6 6 18M6 6l12 12"/></Svg>;

export default function ThemedSelect({value,onChange,options,placeholder,disabled=false,className='',leftIcon,ariaLabel,searchable=false,maxVisible=5,compact=false,name}:Props){
 const [open,setOpen]=useState(false),[isMobile,setIsMobile]=useState(false),[dropPos,setDropPos]=useState<DropPos|null>(null),[search,setSearch]=useState(''),[active,setActive]=useState(-1),[labelText,setLabelText]=useState('');
 const uid=useId(),listId=`${uid}list`,optionId=(i:number)=>`${uid}option${i}`;
 const rootRef=useRef<HTMLDivElement>(null),triggerRef=useRef<HTMLButtonElement>(null),searchRef=useRef<HTMLInputElement>(null),layerRef=useRef<HTMLDivElement>(null),listRef=useRef<HTMLDivElement>(null),handleRef=useRef<HTMLDivElement>(null);
 const searchFocused=useRef(false),dragging=useRef(false),skipClick=useRef(false),typeahead=useRef({text:'',at:0}),anchor=useRef<{top:number;left:number}|null>(null);
 const {sheetRef,backdropRef,handleProps}=useBottomSheetDrag({onClose:()=>setOpen(false),onDragMove:dy=>{
  dragging.current=dy>0;const pill=handleRef.current;if(!pill)return;
  // The handle grows and takes the brand colour as the drag progresses.
  const progress=Math.min(dy/120,1);pill.style.width=`${3+progress*1.5}rem`;pill.style.height=`${.3+progress*.1}rem`;pill.style.background=`color-mix(in srgb,var(--brand) ${Math.round(30+progress*50)}%,transparent)`;
 }});

 const selected=options.find(o=>String(o.value)===String(value));
 const title=ariaLabel||labelText||placeholder||'Select';
 const filtered=searchable&&search?options.filter(o=>o.label.toLowerCase().includes(search.toLowerCase())):options;
 const visible=searchable?filtered.slice(0,maxVisible):filtered;
 // As in HMS, the desktop list offers the placeholder first, to go back to "nothing chosen".
 const rows:Row[]=[...(!searchable&&placeholder&&!isMobile?[{label:placeholder,value:'',placeholder:true}]:[]),...visible.map(o=>({label:o.label,value:String(o.value)}))];

 // A wrapping <label> (like Field) names the control; read its text once, leaving out the select itself.
 useLayoutEffect(()=>{const label=triggerRef.current?.labels?.[0];if(!label||ariaLabel)return;setLabelText([...label.childNodes].filter(n=>!n.contains(rootRef.current)).map(n=>n.textContent).join('').trim());},[ariaLabel]);
 useEffect(()=>{const media=window.matchMedia(MOBILE_QUERY);const sync=()=>setIsMobile(media.matches);sync();media.addEventListener('change',sync);return()=>media.removeEventListener('change',sync);},[]);
 useEffect(()=>{if(!open){setSearch('');setActive(-1);}},[open]);
 useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
 // Promote the list to the top layer as soon as it mounts.
 useLayoutEffect(()=>{const layer=layerRef.current;if(open&&layer&&topLayer&&!layer.matches(':popover-open'))layer.showPopover();},[open,isMobile]);
 useEffect(()=>{if(open&&searchable&&!isMobile){const t=setTimeout(()=>searchRef.current?.focus(),50);return()=>clearTimeout(t);}},[open,searchable,isMobile]);
 // Keep the highlighted option in view by scrolling the list only, never the page (a page scroll closes the list).
 useEffect(()=>{const list=listRef.current,option=open&&active>=0?document.getElementById(optionId(active)):null;if(!list||!option)return;
  if(option.offsetTop<list.scrollTop)list.scrollTop=option.offsetTop;else if(option.offsetTop+option.offsetHeight>list.scrollTop+list.clientHeight)list.scrollTop=option.offsetTop+option.offsetHeight-list.clientHeight;},[open,active]);
 // Close on a click outside, on desktop resize, and on a scroll outside that moves the trigger: the list is placed where the trigger was.
 useEffect(()=>{if(!open)return;
  const inside=(t:EventTarget|null)=>t instanceof Node&&(!!rootRef.current?.contains(t)||!!layerRef.current?.contains(t));
  const moved=()=>{const at=anchor.current,now=triggerRef.current?.getBoundingClientRect();return !at||!now||Math.abs(now.top-at.top)>1||Math.abs(now.left-at.left)>1;};
  const onScroll=(e:Event)=>{if(!searchFocused.current&&!inside(e.target)&&moved())setOpen(false);};
  const onPointerDown=(e:PointerEvent)=>{if(!isMobile&&!inside(e.target))setOpen(false);};
  const onResize=()=>{if(!isMobile)setOpen(false);};
  window.addEventListener('scroll',onScroll,true);window.addEventListener('resize',onResize);document.addEventListener('pointerdown',onPointerDown);
  return()=>{window.removeEventListener('scroll',onScroll,true);window.removeEventListener('resize',onResize);document.removeEventListener('pointerdown',onPointerDown);};
 },[open,isMobile]);

 function place(){
  const trigger=triggerRef.current;if(!trigger)return;const rect=trigger.getBoundingClientRect();anchor.current={top:rect.top,left:rect.left};
  const count=searchable?Math.min(maxVisible,options.length):options.length+(placeholder?1:0);
  const height=Math.min(count*ROW_HEIGHT+16,LIST_MAX)+(searchable?SEARCH_HEIGHT:0),width=Math.max(rect.width,220);
  const openUp=window.innerHeight-rect.bottom<height+8&&rect.top>height;
  const alignRight=width>rect.width&&rect.left+rect.width/2>window.innerWidth/2;
  const left=Math.max(8,Math.min(alignRight?rect.right-width:rect.left,window.innerWidth-width-8));
  setDropPos(openUp?{bottom:window.innerHeight-rect.top+6,left,width,openUp}:{top:rect.bottom+6,left,width,openUp});
 }
 function show(at?:number){if(disabled)return;place();const current=rows.findIndex(r=>r.value===String(value));setActive(at??(current>=0?current:0));setOpen(true);}
 function close(refocus:boolean){setOpen(false);if(refocus)triggerRef.current?.focus();}
 function choose(row:Row|undefined){if(!row||dragging.current)return;onChange(row.value);close(true);}
 function findByText(key:string){
  const now=Date.now(),t=typeahead.current;t.text=now-t.at<700?t.text+key.toLowerCase():key.toLowerCase();t.at=now;
  const start=open&&active>=0?active+(t.text.length===1?1:0):0;
  for(let k=0;k<rows.length;k++){const i=(start+k)%rows.length;if(!rows[i].placeholder&&rows[i].label.toLowerCase().startsWith(t.text))return i;}
  return -1;
 }
 function onKeyDown(e:KeyboardEvent<HTMLElement>){
  const inSearch=e.currentTarget===searchRef.current,printable=e.key.length===1&&!e.ctrlKey&&!e.metaKey&&!e.altKey;
  if(!open){
   if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();show();}
   else if(printable&&e.key!==' '){const i=findByText(e.key);if(i>=0)show(i);}
   return;
  }
  const last=rows.length-1,move=(to:number)=>{e.preventDefault();setActive(Math.max(0,Math.min(last,to)));};
  switch(e.key){
   case 'ArrowDown':return move(active+1);
   case 'ArrowUp':return move(active-1);
   case 'PageDown':return move(active+5);
   case 'PageUp':return move(active-5);
   case 'Home':if(!inSearch)move(0);return;
   case 'End':if(!inSearch)move(last);return;
   case 'Enter':e.preventDefault();choose(rows[active]);return;
   case 'Escape':e.preventDefault();e.stopPropagation();close(true);return;
   case 'Tab':setOpen(false);return;
   case ' ':if(inSearch)return;e.preventDefault();skipClick.current=true;choose(rows[active]);return;
   default:if(printable&&!inSearch){const i=findByText(e.key);if(i>=0)setActive(i);}
  }
 }

 const searchBox=searchable&&<div className="tsel-search"><SearchIcon size={isMobile?16:14}/><input ref={searchRef} type="text" value={search} aria-label={`Search ${title}`} aria-controls={listId} aria-activedescendant={active>=0?optionId(active):undefined} placeholder={`Search ${title.toLowerCase()}…`}
  onChange={e=>{setSearch(e.target.value);setActive(0);}} onKeyDown={onKeyDown} onFocus={()=>{searchFocused.current=true;}} onBlur={()=>{searchFocused.current=false;}}/>
  {search&&<button type="button" className="tsel-search-clear" aria-label="Clear search" onClick={()=>{setSearch('');searchRef.current?.focus();}}><Close/></button>}</div>;
 const notes=<>{rows.length===0&&<div className="tsel-note">{search?`No results for “${search}”`:'Nothing to choose yet.'}</div>}{searchable&&filtered.length>maxVisible&&<div className="tsel-more">{filtered.length-maxVisible} more — type to search</div>}</>;
 const optionRows=rows.map((row,i)=>{const isSelected=row.value===String(value)&&(!!selected||!!row.placeholder);
  return <div key={`${row.value}-${i}`} id={optionId(i)} role="option" aria-selected={isSelected} title={row.label} className={`tsel-option${i===active?' active':''}${row.placeholder?' placeholder':''}`} onMouseEnter={()=>setActive(i)} onClick={()=>choose(row)}>
   {isMobile&&leftIcon&&<div className="tsel-option-icon">{leftIcon}</div>}<div className="tsel-option-label">{row.label}</div>{isSelected&&!row.placeholder&&<div className="tsel-check"><Check size={isMobile?14:16}/></div>}</div>;});
 // Clicks inside the list must not reach a wrapping <label>, which would re-click the trigger.
 const stopLabel={onClick:(e:MouseEvent)=>e.preventDefault(),onMouseDown:(e:MouseEvent)=>{if(e.target!==searchRef.current)e.preventDefault();}};
 const layer=!open||disabled?null:isMobile?
  <div ref={layerRef} popover={topLayer?'manual':undefined} className="tsel-sheet-layer" {...stopLabel}>
   <div ref={backdropRef} className="tsel-backdrop" onClick={()=>setOpen(false)}/>
   <div ref={sheetRef} className="tsel-sheet" role="dialog" aria-label={title}>
    <div className="tsel-sheet-handle" style={handleProps.style} onPointerDown={handleProps.onPointerDown} onPointerMove={handleProps.onPointerMove} onPointerUp={handleProps.onPointerUp} onPointerCancel={handleProps.onPointerCancel}><div ref={handleRef} className="tsel-sheet-pill"/></div>
    <div className="tsel-sheet-head"><p>{title}</p><button type="button" className="tsel-sheet-close" aria-label="Close" onClick={()=>{if(!dragging.current)close(true);}}><Close size={16}/></button></div>
    {searchable&&<div className="tsel-sheet-search">{searchBox}</div>}
    <div ref={listRef} id={listId} role="listbox" aria-label={title} className="tsel-sheet-list">{optionRows}{notes}</div>
   </div>
  </div>
 :dropPos&&<div ref={layerRef} popover={topLayer?'manual':undefined} className={`tsel-popover${dropPos.openUp?' up':''}`} style={{top:dropPos.top,bottom:dropPos.bottom,left:dropPos.left,width:dropPos.width}} {...stopLabel}>
   {searchable&&<div className="tsel-search-wrap">{searchBox}</div>}
   <div ref={listRef} id={listId} role="listbox" aria-label={title} className="tsel-list">{optionRows}{notes}</div>
  </div>;

 return <div ref={rootRef} className={`tsel${compact?' tsel-compact':''}${className?` ${className}`:''}`}>
  <button ref={triggerRef} type="button" role="combobox" className="tsel-trigger" disabled={disabled} aria-label={ariaLabel||labelText||undefined} aria-haspopup="listbox" aria-expanded={open} aria-controls={open?listId:undefined}
   aria-activedescendant={open&&!searchable&&active>=0?optionId(active):undefined} onKeyDown={onKeyDown} onKeyUp={e=>{if(e.key===' ')setTimeout(()=>{skipClick.current=false;});}} onPointerDown={()=>{skipClick.current=false;}}
   onClick={()=>{if(skipClick.current){skipClick.current=false;return;}if(open)close(false);else show();}}>
   {leftIcon&&<span className="tsel-icon">{leftIcon}</span>}
   <span className={selected?'tsel-value':'tsel-value empty'}>{selected?.label??placeholder??'Select'}</span>
   <span className="tsel-chevron"><Chevron/></span>
  </button>
  {name&&<input type="hidden" name={name} value={String(value)}/>}
  {layer&&(topLayer?layer:createPortal(layer,triggerRef.current?.closest('dialog')??document.body))}
 </div>;
}
