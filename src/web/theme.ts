import {useState} from 'react';

export type Theme='light'|'dark';
const KEY='quiznest-theme';
const BROWSER_BAR:Record<Theme,string>={light:'#f5f0e8',dark:'#080e1c'};

export function storedTheme():Theme{
 try{return localStorage.getItem(KEY)==='dark'?'dark':'light';}catch{return 'light';}
}

export function applyTheme(theme:Theme){
 document.documentElement.dataset.theme=theme;
 document.querySelector('meta[name="theme-color"]')?.setAttribute('content',BROWSER_BAR[theme]);
}

export function useTheme(){
 const [theme,setTheme]=useState<Theme>(storedTheme);
 function toggle(){
  const next:Theme=theme==='dark'?'light':'dark';
  applyTheme(next);setTheme(next);
  try{localStorage.setItem(KEY,next);}catch{/* private mode: theme still applies for this visit */}
 }
 return {theme,toggle};
}
