const $=id=>document.getElementById(id);
const store={get(k,d){try{return JSON.parse(localStorage.getItem(k))??d}catch{return d}},set(k,v){localStorage.setItem(k,JSON.stringify(v))}};
let settings=store.get('me_settings',{key:'',bankroll:200,minEv:5,maxStake:4,dailyCap:10});
let bets=store.get('me_bets',[]), fixtures=[];
const today=new Date(); $('date').value=new Date(today.getTime()-today.getTimezoneOffset()*60000).toISOString().slice(0,10);
function money(n){return '$'+Number(n||0).toFixed(2)}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function save(){store.set('me_bets',bets);store.set('me_settings',settings);refreshStats()}
function balance(){return Number(settings.bankroll)+bets.filter(b=>b.status==='settled').reduce((a,b)=>a+Number(b.pnl||0),0)}
function dailyStake(){let d=new Date().toISOString().slice(0,10);return bets.filter(b=>b.date===d&&b.status!=='void').reduce((a,b)=>a+Number(b.stake),0)}
function refreshStats(){
 $('bankroll').textContent=money(balance());$('daily').textContent=money(dailyStake());$('count').textContent=bets.length;
 $('net').textContent=money(bets.reduce((a,b)=>a+Number(b.pnl||0),0));
 $('starting').value=settings.bankroll;$('limit').value=settings.dailyCap;
 renderTracker();
}
function poisson(lambda,k){let p=Math.exp(-lambda);for(let i=1;i<=k;i++)p*=lambda/i;return p}
function goalDist(l){let a=[];for(let i=0;i<=8;i++)a.push(poisson(Math.max(.05,l),i));let sum=a.reduce((x,y)=>x+y,0);return a.map(x=>x/sum)}
function probs(hg,ag){
 let h=goalDist(hg),a=goalDist(ag),home=0,draw=0,away=0,over15=0,over25=0,over35=0,btts=0;
 for(let i=0;i<h.length;i++)for(let j=0;j<a.length;j++){let p=h[i]*a[j];if(i>j)home+=p;else if(i===j)draw+=p;else away+=p;if(i+j>=2)over15+=p;if(i+j>=3)over25+=p;if(i+j>=4)over35+=p;if(i>0&&j>0)btts+=p}
 return {home,draw,away,over15,under15:1-over15,over25,under25:1-over25,over35,under35:1-over35,btts,nbtts:1-btts,homeOrDraw:home+draw,awayOrDraw:away+draw,homeOrAway:home+away,dnbHome:home/(home+away||1),dnbAway:away/(home+away||1),hg,ag}
}
function markets(p){return [
 ['Home win','home'],['Draw','draw'],['Away win','away'],['1X','homeOrDraw'],['X2','awayOrDraw'],['12','homeOrAway'],['Home DNB','dnbHome'],['Away DNB','dnbAway'],['Over 1.5','over15'],['Under 1.5','under15'],['Over 2.5','over25'],['Under 2.5','under25'],['Over 3.5','over35'],['Under 3.5','under35'],['BTTS Yes','btts'],['BTTS No','nbtts']
].map(([name,key])=>({name,key,p:p[key]}))}
async function api(path){let r=await fetch('https://api.football-data.org/v4'+path,{headers:{'X-Auth-Token':settings.key}});if(!r.ok)throw Error('API error '+r.status+' — check token, plan or request limit');return r.json()}
async function recent(teamId){try{let x=await api(`/teams/${teamId}/matches?status=FINISHED&limit=10`);let ms=x.matches||[];let gf=0,ga=0,n=0;for(let m of ms){let isHome=m.homeTeam.id===teamId;let s=m.score.fullTime;if(s.home==null||s.away==null)continue;gf+=isHome?s.home:s.away;ga+=isHome?s.away:s.home;n++}return n?{gf:gf/n,ga:ga/n,n}:null}catch{return null}}
async function modelFor(m){
 let [hr,ar]=await Promise.all([recent(m.homeTeam.id),recent(m.awayTeam.id)]);
 // Blend team's recent scoring/conceding with conservative league-neutral priors.
 let hAttack=hr?hr.gf:.0,aDef=ar?ar.ga:1.35,aAttack=ar?ar.gf:1.1,hDef=hr?hr.ga:1.25;
 let homeLambda=hr&&ar?(.55*hAttack+.45*aDef)*1.08:1.45;
 let awayLambda=hr&&ar?(.55*aAttack+.45*hDef)*.92:1.10;
 return {p:probs(homeLambda,awayLambda),quality:hr&&ar?'Recent form available':'Insufficient form — conservative fallback',samples:(hr?.n||0)+(ar?.n||0)};
}
async function scan(){
 if(!settings.key){$('scanStatus').textContent='No API token saved. Use Load sample or add a free token in Settings.';return}
 $('scan').disabled=true;$('scanStatus').textContent='Loading fixtures and recent team results…';$('matches').innerHTML='';
 try{
 let date=$('date').value,comp=$('comp').value;
 let path=`/matches?dateFrom=${date}&dateTo=${date}`+(comp?`&competitions=${comp}`:'');
 let data=await api(path);fixtures=data.matches||[];
 if(!fixtures.length){$('scanStatus').textContent='No fixtures returned for this date/competition.';return}
 $('scanStatus').textContent=`Found ${fixtures.length} fixtures. Estimating probabilities…`;
 let out=[];for(let m of fixtures){if(!m.homeTeam?.id||!m.awayTeam?.id)continue;let model=await modelFor(m);out.push({...m,...model})}
 fixtures=out;$('scanStatus').textContent=`Analyzed ${out.length} fixtures. Enter bookmaker odds to calculate EV.`;
 renderMatches();
 }catch(e){$('scanStatus').textContent=e.message}
 finally{$('scan').disabled=false}
}
function renderMatches(){
 $('matches').innerHTML=fixtures.map((m,idx)=>{
 let p=m.p;let date=new Date(m.utcDate).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
 let opts=markets(p).map(x=>`<div class="market"><b>${x.name}</b><small>Model: ${(x.p*100).toFixed(1)}% · Fair odds ${(1/x.p).toFixed(2)}</small><input type="number" min="1.01" step=".01" placeholder="Bookmaker odds" data-fixture="${idx}" data-market="${x.key}" data-name="${x.name}"><div class="small" data-ev="${idx}-${x.key}">Enter odds to evaluate</div><button style="width:100%;margin-top:6px" data-add="${idx}-${x.key}" disabled>Add bet</button></div>`).join('');
 return `<article class="card"><div class="matchtop"><span>${esc(m.competition?.name||'Football')} · ${date}</span><span class="pill">${esc(m.quality)}</span></div><div class="teams">${esc(m.homeTeam.name)} <span class="muted">vs</span> ${esc(m.awayTeam.name)}</div><div class="small muted">Recent goals model · λ home ${p.hg.toFixed(2)} / away ${p.ag.toFixed(2)}</div><div class="marketgrid">${opts}</div></article>`
 }).join('');
 document.querySelectorAll('[data-fixture]').forEach(inp=>inp.addEventListener('input',()=>evaluate(inp)));
 document.querySelectorAll('[data-add]').forEach(btn=>btn.addEventListener('click',()=>addBet(btn.dataset.add)));
}
function evaluate(inp){
 let idx=Number(inp.dataset.fixture),key=inp.dataset.market,odds=Number(inp.value),p=markets(fixtures[idx].p).find(x=>x.key===key).p;
 let ev=(p*odds-1)*100,stake=suggestStake(ev),el=document.querySelector(`[data-ev="${idx}-${key}"]`),btn=document.querySelector(`[data-add="${idx}-${key}"]`);
 let valid=odds>1&&Number.isFinite(ev);el.textContent=valid?`EV ${ev>=0?'+':''}${ev.toFixed(1)}% · suggested ${money(stake)}`:'Enter valid odds';
 el.className='small '+(ev>=settings.minEv?'good':ev>0?'warning':'bad');btn.disabled=!(valid&&ev>=settings.minEv&&stake>0);
}
function suggestStake(ev){let raw=ev>=10?3:ev>=settings.minEv?2:0;let cap=Math.min(settings.maxStake,Math.max(0,settings.dailyCap-dailyStake()));return Math.min(raw,cap,Math.max(0,balance()*.02))}
function addBet(id){
 let [idx,key]=id.split('-');idx=Number(idx);let inp=document.querySelector(`input[data-fixture="${idx}"][data-market="${key}"]`),odds=Number(inp.value),m=fixtures[idx],market=markets(m.p).find(x=>x.key===key),ev=(market.p*odds-1)*100,stake=suggestStake(ev);
 if(!stake||dailyStake()+stake>settings.dailyCap)return alert('Daily exposure cap reached.');
 bets.unshift({id:crypto.randomUUID(),date:new Date().toISOString().slice(0,10),match:`${m.homeTeam.name} vs ${m.awayTeam.name}`,market:market.name,odds,prob:market.p,ev,stake,status:'open',pnl:0});
 save();alert(`Added ${market.name} · ${money(stake)} stake.`)
}
function renderTracker(){
 let pnl=bets.reduce((a,b)=>a+Number(b.pnl||0),0),open=bets.filter(b=>b.status==='open').length;
 $('trackerSummary').innerHTML=`<div class="stat"><small>Current bankroll</small><b>${money(balance())}</b></div><div class="stat"><small>Net P/L</small><b>${money(pnl)}</b></div><div class="stat"><small>Open bets</small><b>${open}</b></div><div class="stat"><small>Total staked</small><b>${money(bets.reduce((a,b)=>a+b.stake,0))}</b></div>`;
 $('history').innerHTML=bets.length?`<table><thead><tr><th>Match / market</th><th>Odds</th><th>Stake</th><th>Result</th></tr></thead><tbody>${bets.map(b=>`<tr><td>${esc(b.match)}<br><span class="muted">${esc(b.market)} · EV ${b.ev.toFixed(1)}%</span></td><td>${b.odds}</td><td>${money(b.stake)}</td><td>${b.status==='open'?`<select data-result="${b.id}"><option value="open">Open</option><option value="win">Win</option><option value="loss">Loss</option><option value="void">Void</option></select>`:esc(b.status)+' '+money(b.pnl)}</td></tr>`).join('')}</tbody></table>`:'<p class="muted small">No bets recorded yet.</p>';
 document.querySelectorAll('[data-result]').forEach(s=>s.addEventListener('change',()=>settle(s.dataset.result,s.value)));
}
function settle(id,result){let b=bets.find(x=>x.id===id);if(!b)return;b.status=result;b.pnl=result==='win'?b.stake*(b.odds-1):result==='loss'?-b.stake:0;save()}
document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x===b));['scanner','tracker','settings'].forEach(x=>$(x).classList.toggle('hidden',x!==b.dataset.tab))}));
$('scan').onclick=scan;
$('demo').onclick=()=>{fixtures=[{competition:{name:'Sample League'},utcDate:new Date().toISOString(),homeTeam:{name:'Sample City',id:1},awayTeam:{name:'United Example',id:2},p:probs(1.55,1.05),quality:'Illustrative only'}];$('scanStatus').textContent='Sample fixture only — not real teams, odds or predictions.';renderMatches()};
$('saveSettings').onclick=()=>{settings={key:$('fdkey').value.trim(),bankroll:Number($('bankInput').value)||200,minEv:Number($('minEv').value)||5,maxStake:Number($('maxStake').value)||4,dailyCap:Number($('dailyCap').value)||10};save();$('scanStatus').textContent='Settings saved on this device.';alert('Settings saved locally.')};
$('export').onclick=()=>{let head=['date','match','market','odds','probability','EV','stake','status','pnl'];let csv=[head.join(','),...bets.map(b=>head.map(k=>JSON.stringify(b[k]??'')).join(','))].join('\n');let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='matchedge-bets.csv';a.click();URL.revokeObjectURL(a.href)};
$('clear').onclick=()=>{if(confirm('Delete all bet history on this device?')){bets=[];save()}};
$('starting').onchange=()=>{settings.bankroll=Number($('starting').value)||200;save()};
$('limit').onchange=()=>{settings.dailyCap=Number($('limit').value)||10;save()};
$('fdkey').value=settings.key;$('bankInput').value=settings.bankroll;$('minEv').value=settings.minEv;$('maxStake').value=settings.maxStake;$('dailyCap').value=settings.dailyCap;
refreshStats();
if('serviceWorker'in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
