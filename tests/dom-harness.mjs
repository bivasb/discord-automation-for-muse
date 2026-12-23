export class Text {
  constructor(value){this.nodeType=3;this.nodeValue=value;this.parentElement=null;}
}
// Synthetic DOM nodes test the real tree-walking and composer-selection code.
// This deliberately does not stand in for rendered layout or an actual editor.
export class Element {
  constructor(tag='div',attributes={},children=[]) {
    this.nodeType=1;this.tagName=tag.toUpperCase();this.attributes={...attributes};
    this.parentElement=null;this.childNodes=[];this.disabled=false;this.readOnly=false;
    this.id=attributes.id||'';this.isConnected=true;this.append(...children);
  }
  append(...nodes){for(let node of nodes){if(typeof node==='string')node=new Text(node);node.parentElement=this;this.childNodes.push(node);}}
  hasAttribute(name){return Object.hasOwn(this.attributes,name);}
  getAttribute(name){return this.hasAttribute(name)?this.attributes[name]:null;}
  get previousElementSibling(){const siblings=this.parentElement?.children||[];return siblings[siblings.indexOf(this)-1]||null;}
  contains(node){for(let n=node;n;n=n.parentElement)if(n===this)return true;return false;}
  closest(selector){for(let n=this;n;n=n.parentElement)if(n.matches(selector))return n;return null;}
  querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
  remove(){ if(this.parentElement){this.parentElement.childNodes=this.parentElement.childNodes.filter(x=>x!==this);this.parentElement=null;}this.isConnected=false;}
  dispatchEvent(){}
  get children(){return this.childNodes.filter(n=>n.nodeType===1);}
  get innerText(){return this.rawTextOverride??this.childNodes.map(n=>n.nodeType===3?n.nodeValue:n.innerText).join('');}
  get textContent(){return this.innerText;}
  get isContentEditable(){
    const own=this.getAttribute('contenteditable');
    if(own==='true'||own==='plaintext-only')return true;
    if(own==='false')return false;
    return this.parentElement?.isContentEditable||false;
  }
  matches(selectors){return selectors.split(',').some(value=>{
    const s=value.trim();if(s.startsWith('#'))return this.id===s.slice(1);
    const m=s.match(/^([a-z]+)?(?:\[([^=\^*\]]+)(?:(\^=|\*=|=)"([^"]*)")?\])?$/i);
    if(!m)return false;
    return (!m[1]||this.tagName.toLowerCase()===m[1])&&(!m[2]||(this.hasAttribute(m[2])&&(!m[3]||(m[3]==='=' ? this.getAttribute(m[2])===m[4] : m[3]==='^=' ? this.getAttribute(m[2]).startsWith(m[4]) : this.getAttribute(m[2]).includes(m[4])))));
  });}
  querySelectorAll(selector){
    const found=[];for(const child of this.children){if(child.matches(selector))found.push(child);found.push(...child.querySelectorAll(selector));}return found;
  }
  getClientRects(){return this.hasAttribute('hidden')?[]:[{}];}
}
export class Textarea extends Element {constructor(value='',attributes={}){super('textarea',attributes);this.value=value;}get value(){return this._value;}set value(v){this._value=v;}}
export class Input extends Element {constructor(value='',attributes={}){super('input',attributes);this.value=value;this.type=attributes.type||'text';}get value(){return this._value;}set value(v){this._value=v;}}

export function environment(...roots){
  const body=new Element('body',{},roots);
  const document={body,querySelectorAll:selector=>body.querySelectorAll(selector)};
  return {document,Node:{TEXT_NODE:3,ELEMENT_NODE:1},Element,HTMLElement:Element,
    HTMLTextAreaElement:Textarea,HTMLInputElement:Input,InputEvent:Event,Event,
    getComputedStyle:el=>({visibility:'visible',display:el.hasAttribute('hidden')?'none':'block'}),CSS:{escape:text=>text}};
}
export const idAt = (at,seq=0) => (((BigInt(at)-1420070400000n)<<22n)+BigInt(seq)).toString();
export function discordRow(id,text,author='Alice',options={}){
  const canonical='chat-messages-100000000000000000-'+id;
  const row=new Element('li',{id:canonical,'data-list-item-id':'chat-messages___'+canonical});
  if(author)row.append(new Element('span',{id:'message-username-'+id},[author]));
  if(text!==null)row.append(new Element('div',{id:'message-content-'+id},[text]));
  if(options.embed)row.append(new Element('div',{class:'embedDescription'},[options.embed]));
  if(options.image)row.append(new Element('img',{alt:'Screenshot'}));
  return row;
}
