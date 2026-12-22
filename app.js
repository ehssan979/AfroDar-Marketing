const sectors=[
{name:'الهندسة',desc:'حلول هندسية وتصميم وتنفيذ المشروعات.'},
{name:'الاتصالات',desc:'البنية التحتية للاتصالات وحلول الاتصال.'},
{name:'الطاقة',desc:'حلول وخدمات قطاع الطاقة.'},
{name:'خدمات آبار النفط',desc:'خدمات مساندة لعمليات آبار النفط.'},
{name:'التعدين',desc:'خدمات وأنشطة مرتبطة بقطاع التعدين.'},
{name:'المقاولات',desc:'تنفيذ الأعمال والمشروعات والمقاولات.'},
{name:'التقنية',desc:'الحلول الرقمية والأنظمة والتقنيات.'},
{name:'التجارة',desc:'الأنشطة والخدمات التجارية.'},
{name:'خدمات الاستثمار',desc:'خدمات وفرص الاستثمار.'}
];
const key='afrodarMarketingPostsV1';
let posts=JSON.parse(localStorage.getItem(key)||'[]');
const $=id=>document.getElementById(id);
const save=()=>localStorage.setItem(key,JSON.stringify(posts));
const fmt=d=>d?new Date(d+'T00:00:00').toLocaleDateString('ar',{year:'numeric',month:'short',day:'numeric'}):'غير محدد';
function render(){ $('totalCount').textContent=posts.length;$('reviewCount').textContent=posts.filter(p=>p.status==='مراجعة').length;$('scheduledCount').textContent=posts.filter(p=>p.status==='مجدول').length;$('publishedCount').textContent=posts.filter(p=>p.status==='منشور').length;
const card=p=>`<article class="post-card"><div class="post-info"><b>${esc(p.title)}</b><p>${esc(p.body)}</p><div class="meta"><span>${esc(p.sector)}</span><span>•</span><span>${fmt(p.date)}</span></div></div><div><span class="status ${p.status==='منشور'?'good':'pending'}">${p.status}</span> <button class="text-btn" data-edit="${p.id}">تعديل</button> <button class="text-btn" data-approve="${p.id}">اعتماد</button></div></article>`;
$('recentPosts').innerHTML=posts.length?posts.slice().sort((a,b)=>b.created-a.created).slice(0,5).map(card).join(''):'<div class="empty">لا توجد منشورات بعد. أنشئ أول منشور للبدء.</div>';
$('calendarList').innerHTML=posts.length?posts.slice().sort((a,b)=>(a.date||'').localeCompare(b.date||'')).map(card).join(''):'<div class="empty">جدول المحتوى فارغ حالياً.</div>';
$('sectorGrid').innerHTML=sectors.map(s=>`<article class="sector"><b>${s.name}</b><p>${s.desc}</p></article>`).join('');
document.querySelectorAll('[data-approve]').forEach(b=>b.onclick=()=>{const p=posts.find(x=>x.id===b.dataset.approve);if(p){p.status='مجدول';save();render();}});
document.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>openEditor(b.dataset.edit));
}
function esc(s=''){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function openEditor(id=null){const p=posts.find(x=>x.id===id);$('dialogTitle').textContent=p?'تعديل المنشور':'إنشاء منشور';$('postTitle').value=p?.title||'';$('postSector').value=p?.sector||sectors[0].name;$('postBody').value=p?.body||'';$('postDate').value=p?.date||new Date().toISOString().slice(0,10);$('postForm').dataset.edit=id||'';$('postDialog').showModal();}
$('postSector').innerHTML=sectors.map(s=>`<option>${s.name}</option>`).join('');
$('newPostBtn').onclick=()=>openEditor();$('closeDialog').onclick=$('cancelPost').onclick=()=>$('postDialog').close();
$('postForm').onsubmit=e=>{e.preventDefault();const id=$('postForm').dataset.edit;const p={id:id||crypto.randomUUID(),title:$('postTitle').value.trim(),sector:$('postSector').value,body:$('postBody').value.trim(),date:$('postDate').value,status:'مراجعة',created:Date.now()};if(id){const i=posts.findIndex(x=>x.id===id);posts[i]={...posts[i],...p,status:posts[i].status};}else posts.unshift(p);save();render();$('postDialog').close();};
$('scheduleBtn').onclick=()=>{const start=new Date();const existing=new Set(posts.map(p=>p.date));let made=0;for(let i=0;i<15;i++){const d=new Date(start);d.setDate(d.getDate()+i*2);const date=d.toISOString().slice(0,10);if(existing.has(date))continue;const s=sectors[(posts.length+made)%sectors.length];posts.push({id:crypto.randomUUID(),title:s.name+' | حضور AFRODAR في القطاع',sector:s.name,body:s.desc+'\n\nAFRODAR FOR MULTI ACTIVITIES CO. LTD.\nBuilding Infrastructure. Powering Connectivity. Enabling Growth.',date,status:'مراجعة',created:Date.now()+made});made++;}save();render();alert('تم تجهيز '+made+' مسودة بمواعيد تفصل بينها يومان. راجعها قبل اعتمادها.');};
document.querySelectorAll('.tab').forEach(b=>b.onclick=()=>{document.querySelectorAll('.tab,.panel').forEach(x=>x.classList.remove('active'));b.classList.add('active');$(b.dataset.tab).classList.add('active');});
document.querySelectorAll('[data-goto]').forEach(b=>b.onclick=()=>document.querySelector('[data-tab="'+b.dataset.goto+'"]').click());
render();