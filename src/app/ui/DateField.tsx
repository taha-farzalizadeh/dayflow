import {useRef,useState,type ComponentProps} from 'react';
import {Button,Dialog} from './Controls';
import {useApp} from './context';
import {useCal} from './calendar/data';
import {IconCalendar,NavigationArrow} from './icons';
import {month} from '../../modules/finance';
import {addDays} from '../../modules/planning';
import {readDate,displayDate} from './finance/transactions/model';

export function DateField({jalali,...props}:ComponentProps<'input'> & {jalali:boolean}){
 const input=useRef<HTMLInputElement>(null);
 const [selected,show]=useState<string>();
 const {lang}=useApp();
 function open(){
   let key='';
   try{key=readDate(input.current!.value,jalali)}catch{}
   show(key);
 }
 function choose(key:string){
   const el=input.current!;
   // Route calendar selections through the same controlled/uncontrolled form handlers as typing.
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(el,displayDate(key,jalali));
   el.dispatchEvent(new Event('input',{bubbles:true}));
   if(props.onBlur){el.focus();el.blur()}
   show(undefined);
 }
 return <span className="date-field">
   <input data-slot="input" placeholder={jalali?'1405/01/01':'2026-03-21'} {...props} ref={input} type="text" dir="ltr" onClick={open}/>
   <Button type="button" disabled={props.disabled} aria-label={lang==='fa'?'انتخاب تاریخ':'Pick date'} onClick={open}><IconCalendar size={18}/></Button>
   {selected!==undefined && <Picker j={jalali} selected={selected} choose={choose} close={()=>show(undefined)}/>}
 </span>
}
function Picker({j,selected,choose,close}:{j:boolean;selected:string;choose:(d:string)=>void;close:()=>void}){
 const {l,today,num,pref,fa,yearLabel}=useCal();
 const [typed,write]=useState(displayDate(selected,j));
 const [error,invalid]=useState(false);
 function apply(){
   try{
     if(!/^[0-9۰-۹٠-٩]{4}[-/][0-9۰-۹٠-٩]{1,2}[-/][0-9۰-۹٠-٩]{1,2}$/.test(typed.trim()))throw Error();
     choose(readDate(typed.trim(),j));
   }catch{invalid(true)}
 }
 const [anchor,move]=useState(selected||today);
 const m=month(anchor,j);
 const fmt=(options:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat(fa?'fa-IR':'en-US',{calendar:j?'persian':'gregory',timeZone:'UTC',...options});
 const weekday=fmt({weekday:fa?'narrow':'short'});
 const offset=(new Date(m.start).getUTCDay()-pref.first+7)%7;
 const title=fmt({month:'long'}).format(new Date(m.start))+' '+yearLabel(+m.key.split(':')[1]!.slice(0,4));
 return <Dialog className="planner date-picker" title={title} close={close}>
 <header>
 <Button type="button" aria-label={l('Previous month','ماه قبل')} disabled={m.start<='1900-01-01'} onClick={()=>move(addDays(m.start,-1))}><NavigationArrow/></Button>
 <strong>{title}</strong>
 <Button type="button" aria-label={l('Next month','ماه بعد')} disabled={m.end>='2200-12-31'} onClick={()=>move(addDays(m.end,1))}><NavigationArrow next/></Button>
 </header>
 <div className="date-days">
 {Array.from({length:7},(_,i)=><small key={i}>{weekday.format(Date.UTC(2023,0,1+pref.first+i))}</small>)}
 {Array.from({length:m.length},(_,i)=>{
   const key=addDays(m.start,i);
   return <Button type="button" key={key} style={{gridColumnStart:i?undefined:offset+1}} aria-current={key===today?'date':undefined} aria-pressed={key===selected} disabled={key<'1900-01-01'||key>'2200-12-31'} onClick={()=>choose(key)}>{num(i+1)}</Button>
 })}
 </div>
 <header><Button type="button" onClick={()=>choose(today)}>{l('Today','امروز')}</Button>
 <Button type="button" onClick={close}>{l('Cancel','انصراف')}</Button></header>
 <div className="date-manual">
 <input data-slot="input" aria-label={l('Type date','تایپ تاریخ')} dir="ltr" value={typed} placeholder={displayDate(today,j)} onChange={e=>{write(e.target.value);invalid(false)}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();apply()}}}/>
 <Button type="button" className="primary" onClick={apply}>{l('Apply','تأیید')}</Button>
 </div>
 {error && <small role="alert">{l('Enter a valid date like','نمونه تاریخ معتبر')} <bdi>{displayDate(today,j)}</bdi></small>}
 </Dialog>
}
