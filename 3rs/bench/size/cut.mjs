import { createRequire } from 'node:module'; const req=createRequire(process.env.TREE + '/package.json'); const acorn=req('acorn');
export const misses=[];
// functions/methods by name -> body ranges
function fns(code){const a=acorn.parse(code,{ecmaVersion:'latest',sourceType:'module'}),out=[];(function w(n,cls){if(!n||typeof n!=='object')return;if(Array.isArray(n)){for(const c of n)w(c,cls);return}
 if(n.type==='FunctionDeclaration')out.push([n.id.name,n.body]);if(n.type==='ClassDeclaration')cls=n.id.name;if(n.type==='MethodDefinition')out.push([(cls||'')+'.'+(n.key.name||'')+(n.kind==='get'?':get':n.kind==='set'?':set':''),n.value.body]);
 if(n.type==='AssignmentExpression'&&n.right.type==='FunctionExpression'&&n.left.type==='MemberExpression')out.push(['this.'+n.left.property.name,n.right.body]);
 for(const k in n)if(k!=='type'&&n[k]&&typeof n[k]==='object')w(n[k],cls)})(a);return out}
/** cut(code, name): empty body. cut(code,name,snippet): remove everything after the statement in which snippet ends. */
export function cut(code,name,after){const f=fns(code).find(x=>x[0]===name);if(!f){misses.push('no fn '+name);return code}
 const b=f[1];if(after===undefined)return code.slice(0,b.start+1)+code.slice(b.end-1);
 for(const s of b.body){if(code.slice(s.start,s.end).includes(after))return code.slice(0,s.end)+code.slice(b.end-1)}misses.push('no snippet '+name+' '+after);return code}
export function rep(code,a,b){if(!(a instanceof RegExp?a.test(code):code.includes(a))){misses.push('no rep '+a);return code}if(a instanceof RegExp)a.lastIndex=0;return a instanceof RegExp?code.replace(a,b):code.replaceAll(a,b)}
