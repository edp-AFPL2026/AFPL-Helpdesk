import { Link, useNavigate } from 'react-router-dom';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell,
} from 'recharts';
import { api } from '../api.js';
import { ErrorBox, Loading, fmtDateTime, fmtDay, useFetch } from '../components/ui.jsx';

/* ─── constants ─────────────────────────────────────────────────────── */
const ASSET_STATUS_LABEL = {
  in_use:'In use', upcoming:'Upcoming', in_store:'In store',
  under_repair:'Under repair', expired:'Expired', lost:'Lost',
};
const ASSET_STATUS_COLORS = {
  'In use':'#1e8e5a','In store':'#3a609c',Upcoming:'#0f9aa8',
  'Under repair':'#c77d0a',Expired:'#d93029',Lost:'#6b7684',
};
const AMC_HEALTH_COLORS  = { Healthy:'#1e8e5a','Expiring soon':'#c77d0a',Expired:'#d93029',Inactive:'#9aa7bd' };
const VENDOR_TYPE_LABEL  = { supplier:'Supplier',amc_provider:'AMC Provider',both:'Supplier + AMC Provider' };
const VENDOR_TYPE_COLORS = { Supplier:'#3a609c','AMC Provider':'#0f9aa8','Supplier + AMC Provider':'#7b4fa3' };
const ASSET_GROUPS = {
  it_major:        { label:'IT Assets',       color:'#3a609c', types:['Desktop','CPU','Laptop','Server','Monitor','Printer','Scanner','Router','Switch','Projector','Phone','Tablet','Other'] },
  it_minor:        { label:'IT Accessories',  color:'#0f9aa8', types:['Keyboard','Mouse','WiFi Dongle','Webcam','Other'] },
  office_equipment:{ label:'Office Equipment',color:'#c77d0a', types:['AC','UPS','Other'] },
  non_it_machine:  { label:'Non-IT Machines', color:'#7b4fa3', types:['HDPC Machine','LPDC Machine','GDC','VMC','HMC','Other'] },
};
const GROUP_ORDER = ['it_major','it_minor','office_equipment','non_it_machine'];

function typeToGroup(t){for(const k of GROUP_ORDER)if(ASSET_GROUPS[k].types.includes(t))return k;return null;}
const monthLabel=(p)=>{const[y,m]=p.split('-').map(Number);return new Date(y,m-1,1).toLocaleDateString([],{month:'short',year:'2-digit'});};
function timeAgo(iso){const s=Math.max(0,Math.floor((Date.now()-new Date(iso).getTime())/1000));const u=[['yr',31536000],['mo',2592000],['d',86400],['hr',3600],['min',60]];for(const[n,v]of u){const c=Math.floor(s/v);if(c>=1)return`${c}${n} ago`;}return'now';}

/* ─── Interactive tile grid ─────────────────────────────────────────── */
function TileGrid({ rows, colors, getLink }) {
  const navigate = useNavigate();
  const total = rows.reduce((n,r)=>n+r.value, 0);
  if (total === 0) return <div className="empty">No data yet.</div>;
  const sorted = [...rows].filter(r=>r.value>0).sort((a,b)=>b.value-a.value);
  return (
    <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(100px,1fr))', gap:10, marginTop:8 }}>
      {sorted.map(r => {
        const c   = colors[r.name] || '#9aa7bd';
        const pct = Math.round((r.value / total) * 100);
        const link = getLink ? getLink(r.name) : null;
        return (
          <div
            key={r.name}
            role={link ? 'button' : undefined}
            tabIndex={link ? 0 : undefined}
            onClick={link ? () => navigate(link) : undefined}
            onKeyDown={link ? (e) => e.key === 'Enter' && navigate(link) : undefined}
            title={link ? `View ${r.name} →` : undefined}
            style={{
              borderRadius: 12, padding: '14px 10px 10px', textAlign: 'center',
              background: `${c}10`, border: `1.5px solid ${c}25`,
              cursor: link ? 'pointer' : 'default',
              transition: 'transform .15s, box-shadow .15s, background .15s',
              position: 'relative', overflow: 'hidden',
            }}
            onMouseEnter={e => { if(link){ e.currentTarget.style.transform='translateY(-3px)'; e.currentTarget.style.boxShadow=`0 8px 24px ${c}30`; e.currentTarget.style.background=`${c}1c`; }}}
            onMouseLeave={e => { e.currentTarget.style.transform=''; e.currentTarget.style.boxShadow=''; e.currentTarget.style.background=`${c}10`; }}
          >
            {/* top accent bar */}
            <div style={{ position:'absolute', top:0, left:0, right:0, height:3, background:c, borderRadius:'12px 12px 0 0' }}/>
            <div style={{ fontSize:28, fontWeight:800, color:c, lineHeight:1, marginTop:2 }}>{r.value}</div>
            <div style={{ fontSize:10, fontWeight:700, color:c, marginTop:4, letterSpacing:'0.04em', textTransform:'uppercase', lineHeight:1.3 }}>{r.name}</div>
            {/* progress fill bar */}
            <div style={{ height:5, background:`${c}20`, borderRadius:20, margin:'8px 0 2px', overflow:'hidden' }}>
              <div style={{ width:`${pct}%`, height:'100%', background:c, borderRadius:20, transition:'width .6s ease' }}/>
            </div>
            <div style={{ fontSize:11, fontWeight:700, color:`${c}99` }}>{pct}%</div>
            {link && (
              <div style={{ fontSize:9, color:`${c}70`, marginTop:4, letterSpacing:'0.05em', textTransform:'uppercase', fontWeight:600 }}>
                View →
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ─── Donut gauge — AMC health ───────────────────────────────────────── */
function DonutGauge({ rows, colors, centerValue, centerLabel, centerSub }) {
  const total = rows.reduce((n,r)=>n+r.value, 0);
  if (total === 0) return <div className="empty">No contracts yet.</div>;
  const shown = rows.filter(r=>r.value>0);
  return (
    <div>
      <div style={{ position:'relative', height:190 }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={shown} dataKey="value" nameKey="name"
              innerRadius="52%" outerRadius="80%" paddingAngle={3} isAnimationActive={false}>
              {shown.map(r=><Cell key={r.name} fill={colors[r.name]||'#9aa7bd'}/>)}
            </Pie>
            <Tooltip formatter={(v,n)=>[v,n]} contentStyle={{borderRadius:8,fontSize:12}}/>
          </PieChart>
        </ResponsiveContainer>
        <div style={{ position:'absolute',top:'50%',left:'50%',transform:'translate(-50%,-50%)',textAlign:'center',pointerEvents:'none' }}>
          <div style={{ fontSize:28,fontWeight:800,color:colors[centerLabel]||'#1e8e5a',lineHeight:1 }}>{centerValue}</div>
          <div style={{ fontSize:9,fontWeight:700,color:'var(--muted,#6b7280)',marginTop:2,letterSpacing:'0.05em',textTransform:'uppercase' }}>{centerLabel}</div>
          {centerSub && <div style={{ fontSize:11,fontWeight:600,color:'var(--fg)',marginTop:2 }}>{centerSub}</div>}
        </div>
      </div>
      <div style={{ display:'grid',gridTemplateColumns:'1fr 1fr',gap:'6px 8px',marginTop:6 }}>
        {rows.map(r=>{
          const c=colors[r.name]||'#9aa7bd';
          const p=total>0?Math.round((r.value/total)*100):0;
          return(
            <div key={r.name} style={{display:'flex',alignItems:'center',gap:5,fontSize:11}}>
              <span style={{width:8,height:8,borderRadius:2,background:c,flexShrink:0}}/>
              <span style={{flex:1,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{r.name}</span>
              <b style={{color:c}}>{r.value}</b>
              <span style={{color:'var(--muted,#9aa7bd)',fontSize:10,minWidth:24,textAlign:'right'}}>{p}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ─── Assets by type accordion ───────────────────────────────────────── */
function AssetsByGroup({ rows }) {
  const navigate = useNavigate();
  if (!rows||rows.length===0) return <div className="empty">No assets recorded yet.</div>;
  const grouped={};
  for(const k of GROUP_ORDER) grouped[k]={count:0,types:[]};
  for(const r of rows){const gk=typeToGroup(r.name);if(!gk)continue;grouped[gk].count+=r.value;grouped[gk].types.push({name:r.name,count:r.value});}
  const grand=GROUP_ORDER.reduce((s,k)=>s+grouped[k].count,0)||1;
  return (
    <div style={{display:'flex',flexDirection:'column',gap:12}}>
      {GROUP_ORDER.map(key=>{
        const g=ASSET_GROUPS[key];const{count,types}=grouped[key];
        if(count===0) return null;
        const maxInGroup=Math.max(1,...types.map(t=>t.count));
        const pct=Math.round((count/grand)*100);
        return(
          <div key={key} style={{border:`1px solid ${g.color}28`,borderRadius:10,overflow:'hidden'}}>
            <div role="button" tabIndex={0}
              onClick={()=>navigate(`/admin/assets?group=${key}`)}
              onKeyDown={e=>e.key==='Enter'&&navigate(`/admin/assets?group=${key}`)}
              style={{display:'flex',alignItems:'center',gap:10,padding:'10px 16px',cursor:'pointer',background:`${g.color}10`,borderBottom:`1px solid ${g.color}22`,borderLeft:`4px solid ${g.color}`,userSelect:'none'}}
            >
              <span style={{fontWeight:700,fontSize:13,color:g.color,marginRight:'auto'}}>{g.label}</span>
              <span style={{fontSize:11,fontWeight:600,color:'#6b7280',background:'#f3f4f6',borderRadius:20,padding:'2px 8px'}}>{pct}%</span>
              <span style={{background:g.color,color:'#fff',borderRadius:20,padding:'3px 11px',fontSize:12,fontWeight:700}}>{count}</span>
              <span className="view-link">View all →</span>
            </div>
            <div style={{padding:'10px 16px 12px',display:'flex',flexDirection:'column',gap:7}}>
              {[...types].sort((a,b)=>b.count-a.count).map((t,i)=>(
                <div key={t.name} role="button" tabIndex={0}
                  onClick={()=>navigate(`/admin/assets?type=${encodeURIComponent(t.name)}`)}
                  onKeyDown={e=>e.key==='Enter'&&navigate(`/admin/assets?type=${encodeURIComponent(t.name)}`)}
                  style={{cursor:'pointer',borderRadius:6,padding:'4px 8px',margin:'0 -8px'}}
                  onMouseEnter={e=>{e.currentTarget.style.background=`${g.color}0d`;}}
                  onMouseLeave={e=>{e.currentTarget.style.background='transparent';}}
                >
                  <div style={{display:'flex',alignItems:'center',gap:12}}>
                    <span style={{fontSize:12,fontWeight:600,color:'#374151',minWidth:90,flexShrink:0,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{t.name}</span>
                    <div style={{flex:1,height:8,background:'#edf0f5',borderRadius:6,overflow:'hidden'}}>
                      <div style={{width:`${Math.max(4,(t.count/maxInGroup)*100)}%`,height:'100%',background:i===0?g.color:`${g.color}${Math.round(255*(0.9-i*0.12)).toString(16).padStart(2,'0')}`,borderRadius:6,transition:'width .4s ease'}}/>
                    </div>
                    <span style={{minWidth:22,textAlign:'right',fontSize:12,fontWeight:700,color:g.color,flexShrink:0}}>{t.count}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ─── Pastel stat box — matches ticket dashboard card style ─────────── */
function StatBox({ label, value, to, color, icon }) {
  const inner = (
    <div style={{
      borderRadius: 14, padding: '18px 20px',
      background: `${color}14`,
      border: `1.5px solid ${color}22`,
      display: 'flex', alignItems: 'center', gap: 14,
      transition: 'box-shadow .15s, transform .15s',
      cursor: to ? 'pointer' : 'default',
    }}
    onMouseEnter={e => { if(to){e.currentTarget.style.boxShadow=`0 6px 20px ${color}30`;e.currentTarget.style.transform='translateY(-2px)';}}}
    onMouseLeave={e => { e.currentTarget.style.boxShadow='';e.currentTarget.style.transform=''; }}
    >
      <div style={{
        width: 44, height: 44, borderRadius: 12, flexShrink: 0,
        background: `${color}28`, display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 22,
      }}>{icon}</div>
      <div>
        <div style={{ fontSize: 28, fontWeight: 800, color, lineHeight: 1 }}>{value ?? '—'}</div>
        <div style={{ fontSize: 11, fontWeight: 700, color: `${color}bb`, marginTop: 3, letterSpacing: '0.04em', textTransform: 'uppercase' }}>{label}</div>
      </div>
    </div>
  );
  return to ? <Link to={to} style={{textDecoration:'none',display:'block'}}>{inner}</Link> : inner;
}

/* ─── main dashboard ─────────────────────────────────────────────────── */
export default function AmcDashboard() {
  const { data, error, loading }                               = useFetch(()=>api('/api/assets/dashboard'),[]);
  const { data: warranty, error: warrantyError, loading: wl } = useFetch(()=>api('/api/dashboard/warranty-expiry'),[]);

  if (loading && !data) return <Loading/>;
  if (!data) return <ErrorBox error={error}/>;

  const assetStatusRows = (data.by_status||[]).map(r=>({name:ASSET_STATUS_LABEL[r.status]||r.status,value:r.count}));
  const assetTypeRows   = (data.by_type||[]).map(r=>({name:r.type,value:r.count}));
  const amcHealthRows   = [
    {name:'Healthy',       value:data.healthy_amc       ||0},
    {name:'Expiring soon', value:data.expiring_soon_amc ||0},
    {name:'Expired',       value:data.expired_amc       ||0},
    {name:'Inactive',      value:data.inactive_amc      ||0},
  ];
  const vendorTypeRows = (data.vendor_by_type||[]).map(r=>({name:VENDOR_TYPE_LABEL[r.type]||r.type,value:r.count}));
  const renewalRows    = (data.amc_renewals_by_month||[]).map(r=>({name:monthLabel(r.period),value:r.count}));
  const warrantyRows   = (warranty||[]).map(r=>({name:r.bucket,value:r.count}));
  const totalAMC       = data.total_amc||0;
  const healthyAmc     = data.healthy_amc||0;
  const healthyPct     = totalAMC>0 ? `${Math.round((healthyAmc/totalAMC)*100)}%` : '0%';
  const expiring15     = data.amc_expiring_15_count||0;

  return (
    <div style={{display:'flex',flexDirection:'column',gap:16}}>
      <ErrorBox error={error}/>

      {/* ── KPI strip — same .stat click theme as License dashboard ─ */}
      <div className="grid3" style={{gap:10}}>
        <Link to="/admin/vendors" className="stat click" style={{display:'block'}}>
          <b>{data.total_vendors}</b><span>Total Vendors</span>
        </Link>
        <Link to="/admin/assets" className="stat click" style={{display:'block'}}>
          <b>{data.total_assets}</b><span>Total Assets</span>
        </Link>
        <Link to="/admin/amc" className="stat click" style={{display:'block'}}>
          <b>{data.total_amc}</b><span>Total AMCs</span>
        </Link>
        <Link to="/admin/amc" className="stat closed click" style={{display:'block'}}>
          <b style={{color:'#1e8e5a'}}>{healthyAmc}</b><span>Healthy AMCs</span>
        </Link>
        <Link to="/admin/amc" className="stat prog click" style={{display:'block'}}>
          <b>{data.pending_amc}</b><span>Pending AMCs</span>
        </Link>
        <Link to="/admin/amc" className="stat open click" style={{display:'block'}}>
          <b>{data.expired_amc}</b><span>Expired AMCs</span>
        </Link>
      </div>

      {/* ── Urgent alert banner (only when expiring) ─────────────── */}
      {expiring15 > 0 && (
        <div style={{borderRadius:12,padding:'14px 20px',background:'rgba(217,48,41,.06)',border:'1.5px solid rgba(217,48,41,.28)',borderLeft:'5px solid #d93029',display:'flex',alignItems:'center',gap:16}}>
          <div style={{flex:1}}>
            <div style={{fontSize:15,fontWeight:800,color:'#d93029'}}>⏰ {expiring15} AMC contract{expiring15>1?'s':''} expiring within 15 days</div>
            <div style={{fontSize:12,color:'var(--muted,#6b7280)',marginTop:2}}>Renew before expiry to avoid service gaps.</div>
          </div>
          <Link to="/admin/amc" className="btn danger sm" style={{flexShrink:0,textDecoration:'none'}}>Renew now →</Link>
        </div>
      )}

      {/* ── Row 2: Renewals bar + AMC health donut ───────────────── */}
      <div style={{display:'grid',gridTemplateColumns:'2fr 1fr',gap:16}}>
        <div className="card" style={{minWidth:0}}>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:8}}>
            <div>
              <h2 style={{margin:0}}>AMC Renewals — Next 6 Months</h2>
              <p className="muted small" style={{margin:0}}>Contracts ending each upcoming month.</p>
            </div>
            <Link to="/admin/amc" className="view-link">View all →</Link>
          </div>
          {renewalRows.length===0
            ? <div className="empty" style={{marginTop:12}}>No upcoming renewals recorded.</div>
            : <div style={{width:'100%',height:220,marginTop:12}}>
                <ResponsiveContainer>
                  <BarChart data={renewalRows} margin={{top:4,right:16,left:-18,bottom:4}} barCategoryGap="30%">
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e3e8f0"/>
                    <XAxis dataKey="name" fontSize={11} tickLine={false} axisLine={{stroke:'#cfd8e6'}}/>
                    <YAxis allowDecimals={false} fontSize={11} tickLine={false} axisLine={false}/>
                    <Tooltip contentStyle={{borderRadius:8,fontSize:12}} formatter={v=>[`${v} contract(s)`,'']}/>
                    <Bar dataKey="value" radius={[6,6,0,0]} maxBarSize={36}>
                      {renewalRows.map((_,i)=><Cell key={i} fill={i===0?'#d93029':i===1?'#c77d0a':'#3a609c'}/>)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
          }
        </div>

        <div className="card" style={{minWidth:0}}>
          <h2 style={{margin:0,marginBottom:2}}>AMC Contract Health</h2>
          <p className="muted small" style={{margin:'0 0 10px'}}>Expiry health at a glance.</p>
          <DonutGauge
            rows={amcHealthRows} colors={AMC_HEALTH_COLORS}
            centerValue={healthyPct} centerLabel="Healthy" centerSub={`of ${totalAMC}`}
          />
        </div>
      </div>

      {/* ── Row 3: Asset Status + Vendor Mix + Warranty ──────────── */}
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(260px,1fr))',gap:16}}>
        <div className="card" style={{minWidth:0}}>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:4}}>
            <div>
              <h2 style={{margin:0}}>Asset Status</h2>
              <p className="muted small" style={{margin:0}}>Current state of all tracked assets.</p>
            </div>
            <Link to="/admin/assets" className="view-link">View all →</Link>
          </div>
          <TileGrid rows={assetStatusRows} colors={ASSET_STATUS_COLORS}
            getLink={name => {
              const key = Object.entries(ASSET_STATUS_LABEL).find(([,v])=>v===name)?.[0];
              return key ? `/admin/assets?status=${key}` : '/admin/assets';
            }}
          />
        </div>

        <div className="card" style={{minWidth:0}}>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:4}}>
            <div>
              <h2 style={{margin:0}}>Vendor Mix</h2>
              <p className="muted small" style={{margin:0}}>Vendors by relationship type.</p>
            </div>
            <Link to="/admin/vendors" className="view-link">View all →</Link>
          </div>
          <TileGrid rows={vendorTypeRows} colors={VENDOR_TYPE_COLORS}
            getLink={name => {
              const key = Object.entries(VENDOR_TYPE_LABEL).find(([,v])=>v===name)?.[0];
              return key ? `/admin/vendors?type=${key}` : '/admin/vendors';
            }}
          />
        </div>

        <div className="card" style={{minWidth:0}}>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:4}}>
            <div>
              <h2 style={{margin:0}}>Warranty Expiry</h2>
              {warranty && <p className="muted small" style={{margin:0}}>Assets by warranty time remaining.</p>}
            </div>
            {warranty && <span className="muted small">{(warranty||[]).reduce((n,r)=>n+r.count,0)} asset(s)</span>}
          </div>
          {wl && !warranty
            ? <Loading/>
            : warrantyRows.every(r=>r.value===0)
              ? <div className="empty" style={{marginTop:12}}>No warranty expiries coming up.</div>
              : <div style={{width:'100%',height:180,marginTop:12}}>
                  <p className="muted small" style={{margin:'0 0 6px',fontSize:11}}>Click a bar to filter the asset list.</p>
                  <ResponsiveContainer>
                    <BarChart data={warrantyRows} margin={{top:4,right:8,left:-24,bottom:4}} barCategoryGap="28%"
                      onClick={({activePayload})=>{
                        if (!activePayload?.length) return;
                        const bucket = activePayload[0]?.payload?.name;
                        if (bucket === 'Expired') navigate('/admin/assets?warrantyExpired=1');
                        else if (bucket === 'Within 30 days') navigate('/admin/assets?warrantyExpiring=1');
                        else navigate('/admin/assets');
                      }}
                      style={{cursor:'pointer'}}
                    >
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e3e8f0"/>
                      <XAxis dataKey="name" fontSize={10} tickLine={false} axisLine={{stroke:'#cfd8e6'}} interval={0} angle={-15} textAnchor="end" height={36}/>
                      <YAxis allowDecimals={false} fontSize={10} tickLine={false} axisLine={false}/>
                      <Tooltip contentStyle={{borderRadius:8,fontSize:12}} formatter={v=>[`${v} asset(s)`,'']}/>
                      <Bar dataKey="value" radius={[5,5,0,0]} maxBarSize={32}>
                        {warrantyRows.map((r) => (
                          <Cell key={r.name}
                            fill={r.name==='Expired'?'#d93029':r.name==='Within 30 days'?'#e8820c':'#3a609c'}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
          }
        </div>
      </div>

      {/* ── Row 4: Assets by type full width ─────────────────────── */}
      <div className="card">
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:12}}>
          <div>
            <h2 style={{margin:0}}>Assets by Type</h2>
            <p className="muted small" style={{margin:0}}>Click a group or row to filter the asset list.</p>
          </div>
          <span style={{background:'var(--primary,#3a609c)',color:'#fff',borderRadius:20,padding:'4px 14px',fontSize:12,fontWeight:700}}>{data.total_assets} total</span>
        </div>
        <AssetsByGroup rows={assetTypeRows}/>
      </div>

      {/* ── Row 5: Expiring table + Activity feed ────────────────── */}
      <div style={{display:'grid',gridTemplateColumns:'2fr 1fr',gap:16}}>
        <div className="card" style={{minWidth:0,borderLeft:expiring15>0?'4px solid #d93029':undefined}}>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:8}}>
            <div>
              <h2 style={{margin:0,color:expiring15>0?'#d93029':undefined}}>
                {expiring15>0 ? `⏰ ${expiring15} AMC${expiring15>1?'s':''} Expiring ≤ 15 Days` : '✅ No Urgent Expirations'}
              </h2>
              <p className="muted small" style={{margin:0}}>
                {expiring15>0 ? 'Renew before expiry to avoid service gaps.' : 'All AMC contracts are clear for the next 15 days.'}
              </p>
            </div>
            {expiring15>0 && <Link to="/admin/amc" className="btn danger sm" style={{textDecoration:'none'}}>View all →</Link>}
          </div>
          {expiring15>0 && (
            <div className="table-wrap" style={{margin:0}}>
              <table>
                <thead><tr><th>Code</th><th>Title</th><th>Vendor</th><th>Ends</th><th>Days left</th></tr></thead>
                <tbody>
                  {data.amc_expiring_15.map(c=>(
                    <tr key={c.id}>
                      <td><Link to={`/admin/amc/${c.id}`} style={{fontWeight:600}}>{c.code}</Link></td>
                      <td><Link to={`/admin/amc/${c.id}`}>{c.title}</Link></td>
                      <td>{c.vendor.name}</td>
                      <td>{fmtDay(c.end_date)}</td>
                      <td><span style={{background:c.days_to_expiry<=5?'#d93029':'#c77d0a',color:'#fff',borderRadius:20,padding:'2px 10px',fontSize:11,fontWeight:700}}>{c.days_to_expiry}d</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card" style={{minWidth:0}}>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:4}}>
            <h2 style={{margin:0}}>Recent Activity</h2>
            <Link to="/admin/amc" className="view-link">View all →</Link>
          </div>
          <p className="muted small" style={{margin:'0 0 10px'}}>Latest AMC contract events.</p>
          {data.recent_amc_activity.length===0
            ? <div className="empty">No activity yet.</div>
            : <ul className="activity-feed" style={{margin:0,padding:0}}>
                {data.recent_amc_activity.slice(0,8).map(h=>(
                  <li key={h.id}>
                    <div className="activity-dot"/>
                    <div className="activity-body">
                      <div style={{fontSize:12}}>
                        <Link to={`/admin/amc/${h.contract_id}`} style={{fontWeight:700}}>{h.contract_code}</Link>
                        <span className="muted" style={{fontSize:11}}> · {h.contract_title}</span>
                      </div>
                      <div style={{fontSize:12}}>{h.event}</div>
                      <div className="muted small" style={{fontSize:10}}>{h.by_user_name} · {timeAgo(h.created_at)}</div>
                    </div>
                  </li>
                ))}
              </ul>
          }
        </div>
      </div>
    </div>
  );
}
