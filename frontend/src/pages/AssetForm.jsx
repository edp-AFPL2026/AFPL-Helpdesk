import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import { AutoCodeBadge, Breadcrumb, CurrencyInput, DepartmentSelect, ErrorBox, ImportModal, Loading, Success, downloadBlob, fmtDateTime, useFetch } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { useAuth } from '../auth.jsx';

// Which licenses are relevant for each asset type
const TYPE_LICENSES = {
  Desktop:    [{ name: 'Windows 11 Pro', pub: 'Microsoft', type: 'oem',          scope: 'per_device' }, { name: 'Microsoft 365 Apps', pub: 'Microsoft', type: 'subscription', scope: 'per_user' }, { name: 'Endpoint Protection', pub: '', type: 'subscription', scope: 'per_device' }],
  CPU:        [{ name: 'Windows 11 Pro', pub: 'Microsoft', type: 'oem',          scope: 'per_device' }, { name: 'Microsoft 365 Apps', pub: 'Microsoft', type: 'subscription', scope: 'per_user' }],
  Laptop:     [{ name: 'Windows 11 Pro', pub: 'Microsoft', type: 'oem',          scope: 'per_device' }, { name: 'Microsoft 365 Apps', pub: 'Microsoft', type: 'subscription', scope: 'per_user' }, { name: 'Endpoint Protection', pub: '', type: 'subscription', scope: 'per_device' }],
  Server:     [{ name: 'Windows Server', pub: 'Microsoft', type: 'perpetual',    scope: 'per_device' }, { name: 'SQL Server',         pub: 'Microsoft', type: 'perpetual',    scope: 'per_device' }],
  Printer:    [{ name: 'Printer Driver / Management Suite', pub: '', type: 'perpetual', scope: 'per_device' }],
  Projector:  [],
  Phone:      [{ name: 'Mobile Device Management (MDM)', pub: '', type: 'subscription', scope: 'per_device' }],
  Tablet:     [{ name: 'Mobile Device Management (MDM)', pub: '', type: 'subscription', scope: 'per_device' }],
};

function SuggestedLicenses({ assetType }) {
  const defs = TYPE_LICENSES[assetType];
  const { data: existing } = useFetch(() => api('/api/licenses' + qs({ limit: 200 })), []);
  const [open, setOpen] = useState(true);

  if (!defs || defs.length === 0) return null;

  const existingItems = (existing?.items || []).filter((l) => !l.is_expired);
  const matches = defs.map((d) => {
    const found = existingItems.find((l) =>
      l.name.toLowerCase().includes(d.name.split(' ')[0].toLowerCase()) ||
      d.name.toLowerCase().includes(l.name.split(' ')[0].toLowerCase())
    );
    return { ...d, existing: found || null };
  });

  const newLicenseLink = (d) =>
    `/admin/licenses/new?prefill=${encodeURIComponent(JSON.stringify({ name: d.name, publisher: d.pub, license_type: d.type, scope: d.scope, total_seats: 1 }))}`;

  return (
    <div className="card" style={{ borderLeft: '4px solid var(--accent)', marginTop: 0, marginBottom: 0 }}>
      <div className="row spread" style={{ cursor: 'pointer', userSelect: 'none' }} onClick={() => setOpen((o) => !o)}>
        <div>
          <span style={{ fontWeight: 700 }}>🔑 Suggested Licenses</span>
          <span className="muted small" style={{ marginLeft: 10 }}>
            {matches.length} license type(s) typically needed for a <b>{assetType}</b>
          </span>
        </div>
        <span className="muted" style={{ fontSize: 12 }}>{open ? '▲ Hide' : '▼ Show'}</span>
      </div>

      {open && (
        <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {matches.map((m, i) => (
            <div key={i} style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8,
              background: m.existing ? 'rgba(22,163,74,.06)' : 'rgba(107,114,128,.05)',
              border: `1px solid ${m.existing ? 'rgba(22,163,74,.2)' : 'rgba(107,114,128,.15)'}`,
              borderRadius: 10, padding: '10px 14px',
            }}>
              <div>
                <span style={{ fontWeight: 600, fontSize: 14 }}>{m.name}</span>
                {m.pub && <span className="muted small" style={{ marginLeft: 8 }}>{m.pub}</span>}
                <div className="muted small" style={{ marginTop: 2 }}>
                  {m.type} · {m.scope.replace('_', '-')}
                </div>
              </div>
              <div>
                {m.existing ? (
                  <Link
                    to={`/admin/licenses/${m.existing.id}`}
                    className="secondary sm"
                    style={{ display: 'inline-block', padding: '4px 12px', borderRadius: 6, border: '1px solid var(--border)', background: 'rgba(22,163,74,.1)', color: 'var(--ok,#16a34a)', fontWeight: 600, fontSize: 13, textDecoration: 'none' }}
                  >
                    ✓ View existing: {m.existing.code}
                  </Link>
                ) : (
                  <Link
                    to={newLicenseLink(m)}
                    className="secondary sm"
                    style={{ display: 'inline-block', padding: '4px 12px', borderRadius: 6, border: '1px solid var(--border)', fontSize: 13, textDecoration: 'none', color: 'var(--accent)' }}
                  >
                    + Create license →
                  </Link>
                )}
              </div>
            </div>
          ))}
          <div className="muted small" style={{ marginTop: 2 }}>
            These are suggestions only — no action is required right now. Licenses can also be linked after the asset is created.
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Smart specification schema ──────────────────────────────────────────────
   Each key matches an asset type name exactly. The fields array drives the
   "Specifications" card — only the relevant fields appear for each type.
   Stored as JSON in the existing `specs` text column; free-text fallback for
   any asset whose specs were saved before this schema existed.
   ─────────────────────────────────────────────────────────────────────────── */
const SPEC_SCHEMA = {
  /* ── IT Major ── */
  Desktop: [
    { key: 'cpu',     label: 'Processor',   placeholder: 'e.g. Intel Core i5-12400' },
    { key: 'ram',     label: 'RAM',          placeholder: 'e.g. 16 GB DDR4' },
    { key: 'storage', label: 'Storage',      placeholder: 'e.g. 512 GB SSD' },
    { key: 'gpu',     label: 'Graphics',     placeholder: 'e.g. NVIDIA GTX 1650 (optional)' },
    { key: 'display', label: 'Display',      placeholder: 'e.g. 24" FHD (if bundled)' },
  ],
  CPU: [
    { key: 'cpu',     label: 'Processor',   placeholder: 'e.g. Intel Core i5-12400' },
    { key: 'ram',     label: 'RAM',          placeholder: 'e.g. 16 GB DDR4' },
    { key: 'storage', label: 'Storage',      placeholder: 'e.g. 512 GB SSD' },
    { key: 'gpu',     label: 'Graphics',     placeholder: 'e.g. Integrated / Discrete' },
  ],
  Laptop: [
    { key: 'cpu',     label: 'Processor',   placeholder: 'e.g. Intel Core i7-1265U' },
    { key: 'ram',     label: 'RAM',          placeholder: 'e.g. 16 GB LPDDR5' },
    { key: 'storage', label: 'Storage',      placeholder: 'e.g. 512 GB NVMe SSD' },
    { key: 'display', label: 'Display',      placeholder: 'e.g. 15.6" FHD IPS' },
    { key: 'battery', label: 'Battery',      placeholder: 'e.g. 56 Wh (~8 hrs)' },
  ],
  Server: [
    { key: 'cpu',       label: 'Processor',         placeholder: 'e.g. Intel Xeon Silver 4214R' },
    { key: 'ram',       label: 'RAM',                placeholder: 'e.g. 64 GB ECC DDR4' },
    { key: 'storage',   label: 'Storage / RAID',     placeholder: 'e.g. 4 × 1.8 TB SAS (RAID 5)' },
    { key: 'raid',      label: 'RAID Controller',    placeholder: 'e.g. HP Smart Array P408i' },
    { key: 'form',      label: 'Form Factor',        placeholder: 'e.g. 2U rack' },
    { key: 'network',   label: 'Network Ports',      placeholder: 'e.g. 4 × 1GbE' },
    { key: 'power',     label: 'PSU',                placeholder: 'e.g. 2 × 500 W redundant' },
  ],
  Monitor: [
    { key: 'size',         label: 'Screen Size',    placeholder: 'e.g. 24"' },
    { key: 'resolution',   label: 'Resolution',     placeholder: 'e.g. 1920 × 1080' },
    { key: 'panel',        label: 'Panel Type',     placeholder: 'e.g. IPS / VA / TN' },
    { key: 'refresh_rate', label: 'Refresh Rate',   placeholder: 'e.g. 75 Hz' },
    { key: 'ports',        label: 'Ports',          placeholder: 'e.g. HDMI, DisplayPort, VGA' },
  ],
  Printer: [
    { key: 'print_tech',    label: 'Print Technology', placeholder: 'e.g. Laser / Inkjet / Dot matrix' },
    { key: 'color',         label: 'Color / Mono',     placeholder: 'e.g. Color' },
    { key: 'print_speed',   label: 'Print Speed',      placeholder: 'e.g. 30 ppm' },
    { key: 'max_paper',     label: 'Max Paper Size',   placeholder: 'e.g. A3' },
    { key: 'duplex',        label: 'Duplex',           placeholder: 'e.g. Auto duplex' },
    { key: 'connectivity',  label: 'Connectivity',     placeholder: 'e.g. USB, LAN, Wi-Fi' },
  ],
  Scanner: [
    { key: 'scan_speed',   label: 'Scan Speed',         placeholder: 'e.g. 40 ppm' },
    { key: 'resolution',   label: 'Optical Resolution', placeholder: 'e.g. 600 dpi' },
    { key: 'max_paper',    label: 'Max Paper Size',     placeholder: 'e.g. A4' },
    { key: 'adf',          label: 'ADF Capacity',       placeholder: 'e.g. 50 sheets' },
    { key: 'connectivity', label: 'Connectivity',       placeholder: 'e.g. USB 3.0, Wi-Fi' },
  ],
  Router: [
    { key: 'ports',      label: 'Ports',          placeholder: 'e.g. 4 × GbE LAN + 1 × WAN' },
    { key: 'wifi',       label: 'Wi-Fi Standard', placeholder: 'e.g. Wi-Fi 6 (802.11ax)' },
    { key: 'throughput', label: 'Throughput',     placeholder: 'e.g. 1800 Mbps' },
    { key: 'firmware',   label: 'Firmware',       placeholder: 'e.g. v2.1.4' },
    { key: 'ip',         label: 'IP Address',     placeholder: 'e.g. 192.168.1.1' },
  ],
  Switch: [
    { key: 'ports',    label: 'No. of Ports',       placeholder: 'e.g. 24 × GbE, 2 × SFP' },
    { key: 'managed',  label: 'Managed / Unmanaged',placeholder: 'e.g. Managed L2' },
    { key: 'capacity', label: 'Switching Capacity', placeholder: 'e.g. 56 Gbps' },
    { key: 'vlan',     label: 'VLAN Support',       placeholder: 'e.g. Yes, 802.1Q' },
    { key: 'ip',       label: 'Management IP',      placeholder: 'e.g. 192.168.0.100' },
  ],
  Projector: [
    { key: 'lumens',      label: 'Brightness',        placeholder: 'e.g. 3500 ANSI lumens' },
    { key: 'resolution',  label: 'Native Resolution', placeholder: 'e.g. 1920 × 1080' },
    { key: 'throw',       label: 'Throw Ratio',       placeholder: 'e.g. 1.5–1.9 : 1' },
    { key: 'lamp',        label: 'Lamp Life',         placeholder: 'e.g. 4000 hrs (normal mode)' },
    { key: 'connectivity',label: 'Connectivity',      placeholder: 'e.g. HDMI, VGA, USB' },
  ],
  Phone: [
    { key: 'os',       label: 'OS',       placeholder: 'e.g. Android 13' },
    { key: 'cpu',      label: 'Processor',placeholder: 'e.g. Snapdragon 695' },
    { key: 'ram',      label: 'RAM',      placeholder: 'e.g. 6 GB' },
    { key: 'storage',  label: 'Storage',  placeholder: 'e.g. 128 GB' },
    { key: 'sim',      label: 'SIM',      placeholder: 'e.g. Dual SIM (nano)' },
    { key: 'imei',     label: 'IMEI',     placeholder: 'e.g. 356938035643809' },
  ],
  Tablet: [
    { key: 'os',       label: 'OS',       placeholder: 'e.g. Android 13 / iPadOS 17' },
    { key: 'cpu',      label: 'Processor',placeholder: 'e.g. Apple A15 Bionic' },
    { key: 'ram',      label: 'RAM',      placeholder: 'e.g. 8 GB' },
    { key: 'storage',  label: 'Storage',  placeholder: 'e.g. 256 GB' },
    { key: 'display',  label: 'Display',  placeholder: 'e.g. 10.9" Liquid Retina' },
  ],

  /* ── Office Equipment ── */
  AC: [
    { key: 'capacity',    label: 'Cooling Capacity', placeholder: 'e.g. 1.5 ton' },
    { key: 'ac_type',     label: 'Type',             placeholder: 'e.g. Split / Cassette / Window' },
    { key: 'energy_star', label: 'Energy Rating',    placeholder: 'e.g. 5 Star BEE' },
    { key: 'refrigerant', label: 'Refrigerant',      placeholder: 'e.g. R-32' },
    { key: 'power',       label: 'Power Input',      placeholder: 'e.g. 1.5 kW' },
  ],
  UPS: [
    { key: 'kva',         label: 'KVA Rating',    placeholder: 'e.g. 10 KVA' },
    { key: 'kw',          label: 'Power (kW)',    placeholder: 'e.g. 8 kW' },
    { key: 'battery',     label: 'Battery Type',  placeholder: 'e.g. VRLA / Lithium-ion' },
    { key: 'backup',      label: 'Backup Time',   placeholder: 'e.g. 30 min at full load' },
    { key: 'input_v',     label: 'Input Voltage', placeholder: 'e.g. 220–240 V' },
    { key: 'phases',      label: 'Phases',        placeholder: 'e.g. Single / Three phase' },
  ],

  /* ── Non-IT Foundry Machines ── */
  'HDPC Machine': [
    { key: 'clamping_force',    label: 'Clamping Force',      placeholder: 'e.g. 400 tons' },
    { key: 'shot_weight',       label: 'Shot Weight',         placeholder: 'e.g. 2500 g' },
    { key: 'injection_pressure',label: 'Injection Pressure',  placeholder: 'e.g. 180 bar' },
    { key: 'platen_size',       label: 'Platen Size',         placeholder: 'e.g. 750 × 650 mm' },
    { key: 'shot_volume',       label: 'Shot Volume',         placeholder: 'e.g. 1200 cm³' },
    { key: 'cycle_time',        label: 'Avg Cycle Time',      placeholder: 'e.g. 45 sec' },
    { key: 'control_system',    label: 'Control System',      placeholder: 'e.g. Siemens S7-300' },
    { key: 'power_kw',          label: 'Power Consumption',   placeholder: 'e.g. 75 kW' },
    { key: 'year_mfg',          label: 'Year of Manufacture', placeholder: 'e.g. 2019' },
    { key: 'alloy',             label: 'Suitable Alloy',      placeholder: 'e.g. Aluminium, Zinc, Magnesium' },
  ],
  'LPDC Machine': [
    { key: 'clamping_force',  label: 'Clamping Force',      placeholder: 'e.g. 150 tons' },
    { key: 'furnace_cap',     label: 'Furnace Capacity',    placeholder: 'e.g. 500 kg' },
    { key: 'op_pressure',     label: 'Operating Pressure',  placeholder: 'e.g. 0.5–1.2 bar' },
    { key: 'mold_size',       label: 'Mold Size',           placeholder: 'e.g. 600 × 500 mm' },
    { key: 'cycle_time',      label: 'Avg Cycle Time',      placeholder: 'e.g. 90 sec' },
    { key: 'control_system',  label: 'Control System',      placeholder: 'e.g. PLC Siemens' },
    { key: 'power_kw',        label: 'Power Consumption',   placeholder: 'e.g. 40 kW' },
    { key: 'year_mfg',        label: 'Year of Manufacture', placeholder: 'e.g. 2020' },
    { key: 'alloy',           label: 'Alloy Handled',       placeholder: 'e.g. Aluminium A380' },
  ],
  GDC: [
    { key: 'mold_capacity', label: 'Mold Capacity',       placeholder: 'e.g. 50 kg' },
    { key: 'tilt_angle',    label: 'Tilt Angle Range',    placeholder: 'e.g. 0°–90°' },
    { key: 'op_temp',       label: 'Operating Temp.',     placeholder: 'e.g. 650–720 °C' },
    { key: 'mold_material', label: 'Mold Material',       placeholder: 'e.g. H13 Tool Steel' },
    { key: 'cycle_time',    label: 'Avg Cycle Time',      placeholder: 'e.g. 120 sec' },
    { key: 'control_system',label: 'Control System',      placeholder: 'e.g. Manual / Semi-auto / Auto' },
    { key: 'power_kw',      label: 'Power Consumption',   placeholder: 'e.g. 15 kW' },
    { key: 'alloy',         label: 'Alloy Handled',       placeholder: 'e.g. Aluminium, Brass' },
  ],
  VMC: [
    { key: 'table_size',   label: 'Table Size',              placeholder: 'e.g. 1000 × 500 mm' },
    { key: 'xyz_travel',   label: 'X / Y / Z Travel',        placeholder: 'e.g. 800 / 500 / 500 mm' },
    { key: 'spindle_rpm',  label: 'Spindle Speed',           placeholder: 'e.g. 8000 RPM' },
    { key: 'spindle_kw',   label: 'Spindle Power',           placeholder: 'e.g. 11 kW' },
    { key: 'tool_mag',     label: 'Tool Magazine (ATC)',     placeholder: 'e.g. 24 tools' },
    { key: 'cnc_control',  label: 'CNC Control',             placeholder: 'e.g. Fanuc 0i-MF' },
    { key: 'axes',         label: 'No. of Axes',             placeholder: 'e.g. 3 / 4 / 5' },
    { key: 'accuracy',     label: 'Positioning Accuracy',   placeholder: 'e.g. ±0.005 mm' },
    { key: 'power_kw',     label: 'Power Consumption',       placeholder: 'e.g. 22 kW' },
    { key: 'year_mfg',     label: 'Year of Manufacture',     placeholder: 'e.g. 2021' },
  ],
  HMC: [
    { key: 'pallet_size',  label: 'Pallet Size',           placeholder: 'e.g. 500 × 500 mm' },
    { key: 'xyz_travel',   label: 'X / Y / Z Travel',      placeholder: 'e.g. 630 / 630 / 630 mm' },
    { key: 'spindle_rpm',  label: 'Spindle Speed',         placeholder: 'e.g. 6000 RPM' },
    { key: 'spindle_kw',   label: 'Spindle Power',         placeholder: 'e.g. 22 kW' },
    { key: 'tool_mag',     label: 'Tool Magazine (ATC)',   placeholder: 'e.g. 60 tools' },
    { key: 'cnc_control',  label: 'CNC Control',           placeholder: 'e.g. Siemens 840D sl' },
    { key: 'pallets',      label: 'No. of Pallets',        placeholder: 'e.g. 2' },
    { key: 'axes',         label: 'No. of Axes',           placeholder: 'e.g. 4 (X, Y, Z, B)' },
    { key: 'accuracy',     label: 'Positioning Accuracy', placeholder: 'e.g. ±0.004 mm' },
    { key: 'power_kw',     label: 'Power Consumption',     placeholder: 'e.g. 37 kW' },
    { key: 'year_mfg',     label: 'Year of Manufacture',   placeholder: 'e.g. 2022' },
  ],
};

/* Which asset types show OS / License key fields */
const SHOW_OS_LICENSE = new Set(['Desktop', 'CPU', 'Laptop', 'Server', 'Phone', 'Tablet']);

/* Parse stored specs — returns structured object (from JSON) or null for legacy free-text */
function parseSpecs(raw) {
  if (!raw) return {};
  try { const v = JSON.parse(raw); return (v && typeof v === 'object' && !Array.isArray(v)) ? v : null; }
  catch { return null; }  // null = legacy free-text, show in fallback textarea
}

/* Serialize structured spec fields → compact JSON, or null if all blank */
function serializeSpecs(fields) {
  const filled = Object.fromEntries(Object.entries(fields).filter(([, v]) => v && v.trim()));
  return Object.keys(filled).length ? JSON.stringify(filled) : null;
}

const ASSET_GROUPS = [
  {
    key: 'it_major', label: 'IT Asset', category: 'it', asset_class: 'major', full_tracking: true,
    types: ['Desktop', 'CPU', 'Laptop', 'Server', 'Monitor', 'Printer', 'Scanner', 'Router', 'Switch', 'Projector', 'Phone', 'Tablet', 'Other'],
  },
  {
    key: 'it_minor', label: 'IT Accessory', category: 'it', asset_class: 'minor', full_tracking: false,
    types: ['Keyboard', 'Mouse', 'WiFi Dongle', 'Webcam', 'Other'],
  },
  {
    key: 'office_equipment', label: 'Office Equipment', category: 'non_it', asset_class: 'major', full_tracking: true,
    types: ['AC', 'UPS', 'Other'],
  },
  {
    key: 'non_it_machine', label: 'Foundry Machines', category: 'non_it', asset_class: 'major', full_tracking: true,
    types: ['HDPC Machine', 'LPDC Machine', 'GDC', 'VMC', 'HMC', 'Other'],
  },
];

function groupForType(type) {
  return ASSET_GROUPS.find((g) => g.types.includes(type)) || null;
}

const STATUS_LABEL = {
  in_use: 'In use', upcoming: 'Upcoming (ordered)', in_store: 'In store (spare)', under_repair: 'Under repair',
  expired: 'Expired', lost: 'Lost',
};

const EMPTY = {
  asset_group: '', type: '', type_other: '', brand: '', model: '', serial_number: '', sap_product_code: '', status: 'in_store',
  purchase_date: '', invoice_no: '', purchase_cost: '', warranty_start: '', warranty_end: '',
  department: '', location: '', specs: '', specFields: {}, os_name: '', license_key: '', notes: '',
};

const sizeText = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export default function AssetForm() {
  const { id } = useParams();
  const editId = id ? Number(id) : null;
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data: existing, loading: loadingExisting, reload } = useFetch(
    () => (editId ? api(`/api/assets/${editId}`) : Promise.resolve(null)),
    [editId]
  );
  const { data: nextTag } = useFetch(() => (editId ? Promise.resolve(null) : api('/api/assets/next-tag')), [editId]);
  // For non-admin/non-asset-manager users, default department to their own department
  const isFullAccess = user?.role === 'admin' || user?.is_asset_manager;
  const defaultDept = (!editId && !isFullAccess) ? (user?.department || '') : '';
  // Restrict available asset groups based on user's create_asset_groups permission (empty = all)
  const allowedGroups = (isFullAccess || !user?.create_asset_groups?.length)
    ? ASSET_GROUPS
    : ASSET_GROUPS.filter((g) => user.create_asset_groups.includes(g.key));
  // Auto-select the group when only one is allowed
  const defaultGroup = (!editId && allowedGroups.length === 1) ? allowedGroups[0].key : '';
  const [f, setF] = useState({ ...EMPTY, department: defaultDept, asset_group: defaultGroup });
  const [attachment, setAttachment] = useState(null);
  const attachmentInput = useRef(null);
  const [msg, setMsg] = useState({ error: '', ok: '' });
  const [saving, setSaving] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const downloadTemplate = async () => {
    try {
      const group = f.asset_group || 'it_major';
      const groupLabel = ASSET_GROUPS.find((g) => g.key === group)?.label || 'Asset';
      const filename = `asset-import-${group}.xlsx`;
      downloadBlob(await api(`/api/assets/import-template?group=${encodeURIComponent(group)}`, { blob: true }), filename);
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  useEffect(() => {
    if (existing) {
      const grp = groupForType(existing.type);
      const knownType = grp && grp.types.includes(existing.type);
      setF({
        asset_group: grp ? grp.key : '',
        type: knownType ? existing.type : (grp ? 'Other' : existing.type),
        type_other: knownType ? '' : existing.type,
        brand: existing.brand || '', model: existing.model || '',
        serial_number: existing.serial_number || '', sap_product_code: existing.sap_product_code || '',
        status: existing.status,
        purchase_date: existing.purchase_date || '', invoice_no: existing.invoice_no || '',
        purchase_cost: existing.purchase_cost ?? '', warranty_start: existing.warranty_start || '',
        warranty_end: existing.warranty_end || '',
        department: existing.department || '', location: existing.location || '',
        specs: existing.specs || '',
        specFields: parseSpecs(existing.specs) || {},
        os_name: existing.os_name || '', license_key: existing.license_key || '', notes: existing.notes || '',
      });
    }
  }, [existing]);

  if (editId && loadingExisting && !existing) return <Loading />;
  if (editId && !loadingExisting && !existing) {
    return (
      <div>
        <ErrorBox error="Asset not found." />
        <Breadcrumb trail={[['Company Assets', '/admin/assets'], ['Edit Asset']]} />
      </div>
    );
  }

  const basePayload = () => ({
    type: (f.type === 'Other' ? f.type_other : f.type).trim(),
    brand: f.brand || null, model: f.model || null, serial_number: f.serial_number || null,
    sap_product_code: f.sap_product_code.trim(),
    purchase_date: f.purchase_date || null, invoice_no: f.invoice_no || null,
    purchase_cost: f.purchase_cost === '' ? null : Number(f.purchase_cost),
    warranty_start: f.warranty_start || null, warranty_end: f.warranty_end || null,
    department: f.department || null, location: f.location || null,
    specs: (SPEC_SCHEMA[f.type === 'Other' ? '' : f.type] ? serializeSpecs(f.specFields) : f.specs || null),
    os_name: f.os_name || null, license_key: f.license_key || null, notes: f.notes || null,
  });

  const resetForAnother = () => {
    setF(EMPTY);
    setAttachment(null);
    if (attachmentInput.current) attachmentInput.current.value = '';
  };

  const save = async (e, addAnother = false) => {
    e.preventDefault();
    setMsg({ error: '', ok: '' });
    setSaving(true);
    try {
      if (editId) {
        await api(`/api/assets/${editId}`, { method: 'PATCH', json: basePayload() });
      } else {
        const form = new FormData();
        const payload = { ...basePayload(), status: f.status };
        Object.entries(payload).forEach(([k, v]) => {
          if (v !== null && v !== undefined) form.append(k, v);
        });
        if (attachment) form.append('file', attachment);
        await api('/api/assets/create-with-attachment', { method: 'POST', form });
      }
      if (addAnother) {
        resetForAnother();
        setMsg({ error: '', ok: 'Asset added. Add another below.' });
      } else {
        navigate('/admin/assets', { state: { toast: editId ? 'Asset updated' : 'Asset added' } });
      }
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    } finally {
      setSaving(false);
    }
  };

  const addAttachmentNow = async (file) => {
    if (!editId || !file) return;
    try {
      const form = new FormData();
      form.append('file', file);
      await api(`/api/assets/${editId}/attachments`, { method: 'POST', form });
      if (attachmentInput.current) attachmentInput.current.value = '';
      setAttachment(null);
      reload();
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  const removeAttachment = async (att) => {
    if (!window.confirm(`Remove "${att.filename}"?`)) return;
    try {
      await api(`/api/assets/${editId}/attachments/${att.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  const openAttachment = async (att) => {
    try {
      const blob = await api(`/api/assets/${editId}/attachments/${att.id}`, { blob: true });
      const url = URL.createObjectURL(blob);
      if (!window.open(url, '_blank')) {
        const el = document.createElement('a');
        el.href = url;
        el.download = att.filename;
        el.click();
      }
    } catch (err) {
      setMsg({ error: err.message, ok: '' });
    }
  };

  return (
    <div>
      {importOpen && (
        <ImportModal
          title="Import assets"
          description="Upload a filled-in copy of the import template (.xlsx, or .csv with the same columns). Each row is validated on its own, so a few bad rows do not stop the good ones."
          endpoint="/api/assets/import"
          itemLabel="asset"
          onClose={() => setImportOpen(false)}
          onDone={(m) => {
            setImportOpen(false);
            setMsg({ error: '', ok: m });
            navigate('/admin/assets', { state: { toast: m } });
          }}
        />
      )}
      <Breadcrumb trail={[['Company Assets', '/admin/assets'], [editId ? 'Edit Asset' : 'Add Asset']]} />
      <div className="page-head">
        <div>
          {(() => {
            const g = ASSET_GROUPS.find((g) => g.key === f.asset_group);
            const groupLabel = g ? g.label : 'Asset';
            return (
              <>
                <h1>{editId ? `Edit ${groupLabel}${existing ? ` — ${existing.tag}` : ''}` : `Add ${groupLabel}`}</h1>
                <span className="muted">
                  {f.asset_group === 'non_it_machine' ? 'Foundry / production machine — specs, service contract and plant location' :
                   f.asset_group === 'office_equipment' ? 'Office equipment — service / warranty, location and specs' :
                   f.asset_group === 'it_minor' ? 'IT accessory — quick registration, minimal tracking' :
                   'IT equipment — inventory, assignment and lifecycle'}
                </span>
              </>
            );
          })()}
          {!editId && <AutoCodeBadge label="Asset tag will be:" code={nextTag?.tag} />}
        </div>
        {!editId && (
          <div className="row">
            <button type="button" className="secondary sm" onClick={downloadTemplate} title={`Download ${ASSET_GROUPS.find((g) => g.key === f.asset_group)?.label || 'asset'} import template`}>
              ⬇ Template{f.asset_group ? ` (${ASSET_GROUPS.find((g) => g.key === f.asset_group)?.label || ''})` : ''}
            </button>
            <button type="button" className="secondary sm" onClick={() => setImportOpen(true)}>
              Import
            </button>
          </div>
        )}
      </div>

      <form onSubmit={(e) => save(e, false)}>
        <ErrorBox error={msg.error} />
        <Success message={msg.ok} />

        <div className="card">
          <h2>Basic info</h2>
          {/* Two-step group → type picker */}
          {(() => {
            const selectedGroup = ASSET_GROUPS.find((g) => g.key === f.asset_group) || null;
            const isMinor = selectedGroup && !selectedGroup.full_tracking;
            return (
              <>
                <div className="grid3">
                  <div className="field">
                    <label>Asset tag</label>
                    <input value={editId ? existing?.tag || '' : nextTag?.tag || '—'} disabled style={{ fontFamily: 'monospace', fontWeight: 700, letterSpacing: 1 }} />
                    <span className="muted small">System-generated — assigned on save</span>
                  </div>
                  <div className="field">
                    <label>Group *</label>
                    <Select
                      value={f.asset_group}
                      onChange={(e) => setF({ ...f, asset_group: e.target.value, type: '', type_other: '' })}
                      required
                    >
                      <option value="">— select group —</option>
                      {allowedGroups.map((g) => (
                        <option key={g.key} value={g.key} data-description={g.category === 'it' ? 'IT' : 'Non-IT'}>
                          {g.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="field">
                    <label>Type *</label>
                    <Select
                      value={f.type}
                      onChange={(e) => setF({ ...f, type: e.target.value, type_other: '', specFields: {}, specs: '' })}
                      required
                      disabled={!f.asset_group}
                    >
                      <option value="">— select type —</option>
                      {selectedGroup && selectedGroup.types.map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </Select>
                    {f.type === 'Other' && (
                      <input
                        value={f.type_other}
                        onChange={(e) => setF({ ...f, type_other: e.target.value })}
                        placeholder="Enter custom type name"
                        required
                        maxLength={60}
                        style={{ marginTop: 6 }}
                      />
                    )}
                  </div>
                </div>
                <div className={isMinor ? 'grid2' : 'grid3'}>
                  <div className="field">
                    <label>Brand</label>
                    <input value={f.brand} onChange={set('brand')} />
                  </div>
                  <div className="field">
                    <label>Model</label>
                    <input value={f.model} onChange={set('model')} />
                  </div>
                  <div className="field">
                    <label>Serial number</label>
                    <input value={f.serial_number} onChange={set('serial_number')} />
                  </div>
                </div>
                {!isMinor && (
                  <div className="grid3">
                    <div className="field">
                      <label>SAP product code *</label>
                      <input value={f.sap_product_code} onChange={set('sap_product_code')} required={!isMinor} />
                    </div>
                  </div>
                )}
                {isMinor && (
                  <div className="grid3">
                    <div className="field">
                      <label>SAP product code <span className="muted small">(optional for accessories)</span></label>
                      <input value={f.sap_product_code} onChange={set('sap_product_code')} />
                    </div>
                  </div>
                )}
              </>
            );
          })()}
          {!editId && (
            <div className="grid3">
              <div className="field">
                <label>Status</label>
                <Select value={f.status} onChange={set('status')}>
                  {Object.entries(STATUS_LABEL).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </Select>
              </div>
            </div>
          )}
        </div>

        {!editId && f.type && f.type !== 'Other' && f.asset_group === 'it_major' && (
          <SuggestedLicenses assetType={f.type} />
        )}

        {(() => {
          const grp = ASSET_GROUPS.find((g) => g.key === f.asset_group);
          const gk = grp?.key || '';
          const isMinorGroup = grp && !grp.full_tracking;
          const warrantyLabel = gk === 'non_it_machine' ? 'Service contract' : gk === 'office_equipment' ? 'Service / warranty' : 'Warranty';
          const purchaseSubtitle =
            gk === 'non_it_machine' ? 'Record the acquisition cost and service contract dates for maintenance planning.' :
            gk === 'office_equipment' ? 'Record the purchase details and the service or warranty period.' :
            isMinorGroup ? 'Date and invoice are enough for accessories — cost tracking is optional.' :
            'Vendor is linked from the Vendors page when needed — it isn\'t asked here.';

          return (
            <div className="card">
              <h2>Purchase info</h2>
              <div className="muted small" style={{ marginBottom: 8 }}>{purchaseSubtitle}</div>
              <div className="grid3">
                <div className="field">
                  <label>Purchase date</label>
                  <input type="date" value={f.purchase_date} onChange={set('purchase_date')} />
                </div>
                <div className="field">
                  <label>Invoice no.</label>
                  <input value={f.invoice_no} onChange={set('invoice_no')} />
                </div>
                {!isMinorGroup && (
                  <div className="field">
                    <label>Cost (₹)</label>
                    <CurrencyInput value={f.purchase_cost} onChange={set('purchase_cost')} placeholder="e.g. 50,000" />
                  </div>
                )}
              </div>
              {!isMinorGroup && (
                <div className="grid2">
                  <div className="field">
                    <label>{warrantyLabel} start</label>
                    <input type="date" value={f.warranty_start} onChange={set('warranty_start')} />
                  </div>
                  <div className="field">
                    <label>{warrantyLabel} end</label>
                    <input type="date" value={f.warranty_end} onChange={set('warranty_end')} />
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {!editId && (
          <div className="card">
            {(() => {
              const gk = ASSET_GROUPS.find((g) => g.key === f.asset_group)?.key || '';
              const isMachine = gk === 'non_it_machine';
              const isOffice = gk === 'office_equipment';
              const cardTitle = isMachine ? 'Plant & Location' : isOffice ? 'Location' : 'Assignment';
              const deptLabel = isMachine ? 'Production department' : isOffice ? 'Department / floor' : 'Department';
              const locPlaceholder = isMachine ? 'e.g. Shop floor A, Bay 3' : isOffice ? 'e.g. 3rd floor, Server room' : '3rd floor, IT store…';
              const footNote =
                isMachine ? 'Machines are fixed to a plant location. Use the Location field to record the exact bay or station.' :
                isOffice ? 'Office equipment is assigned to a location, not a person. Person assignment can be set later from the detail page if needed.' :
                'Assigning to a specific person and the assigned date are set from the Assign action on the asset\'s detail page after it\'s added.';
              return (
                <>
                  <h2>{cardTitle}</h2>
                  <div className="grid2">
                    <div className="field">
                      <label>{deptLabel}</label>
                      <DepartmentSelect value={f.department} onChange={set('department')} current={f.department} required={false} />
                    </div>
                    <div className="field">
                      <label>Location</label>
                      <input value={f.location} onChange={set('location')} placeholder={locPlaceholder} />
                    </div>
                  </div>
                  <div className="muted small">{footNote}</div>
                </>
              );
            })()}
          </div>
        )}

        {/* ── Smart Specifications card ── */}
        {(() => {
          const resolvedType = f.type === 'Other' ? '' : f.type;
          const schema = SPEC_SCHEMA[resolvedType] || null;
          const showOsLic = SHOW_OS_LICENSE.has(resolvedType);
          const legacySpecs = !schema && f.specs && parseSpecs(f.specs) === null ? f.specs : '';
          const gk = ASSET_GROUPS.find((g) => g.key === f.asset_group)?.key || '';
          const specsCardTitle =
            gk === 'non_it_machine' ? 'Machine Specifications' :
            gk === 'office_equipment' ? 'Equipment Specifications' :
            gk === 'it_minor' ? 'Details' :
            'Technical Specifications';
          // Only render if a type is selected
          if (!resolvedType && !f.type) return null;

          return (
            <div className="card">
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 14 }}>
                <h2 style={{ margin: 0 }}>{specsCardTitle}</h2>
                {resolvedType && (
                  <span className="chip" style={{ fontSize: '.78rem' }}>{resolvedType}</span>
                )}
              </div>

              {/* OS + License key — only for computing assets */}
              {showOsLic && (
                <div className="grid2" style={{ marginBottom: 12 }}>
                  <div className="field">
                    <label>Operating system</label>
                    <input value={f.os_name} onChange={set('os_name')} placeholder="e.g. Windows 11 Pro" />
                  </div>
                  <div className="field">
                    <label>License key</label>
                    <input value={f.license_key} onChange={set('license_key')} placeholder="If applicable" />
                  </div>
                </div>
              )}

              {/* Structured spec fields — rendered per type schema */}
              {schema && schema.length > 0 && (
                <div className="grid2">
                  {schema.map((field) => (
                    <div className="field" key={field.key}>
                      <label>{field.label}</label>
                      <input
                        value={f.specFields[field.key] || ''}
                        onChange={(e) => setF((prev) => ({
                          ...prev,
                          specFields: { ...prev.specFields, [field.key]: e.target.value },
                        }))}
                        placeholder={field.placeholder}
                        maxLength={120}
                      />
                    </div>
                  ))}
                </div>
              )}

              {/* Legacy free-text specs (assets saved before structured schema) */}
              {legacySpecs && (
                <div className="field" style={{ marginTop: 8 }}>
                  <label>Specs (legacy)</label>
                  <input value={f.specs} onChange={set('specs')} />
                  <span className="muted small">Previously saved as free text — fill the fields above to convert.</span>
                </div>
              )}

              {/* Fallback for "Other" type or types not in the schema */}
              {!schema && !legacySpecs && (
                <div className="field">
                  <label>Specs</label>
                  <input value={f.specs} onChange={set('specs')} placeholder="Describe the key specifications…" />
                </div>
              )}
            </div>
          );
        })()}

        <div className="card">
          <h2>Notes &amp; attachments</h2>
          <div className="field">
            <label>Notes</label>
            <input value={f.notes} onChange={set('notes')} />
          </div>

          {!editId && (
            <div className="field">
              <label>Attachment (optional)</label>
              <input ref={attachmentInput} type="file" accept=".pdf,image/jpeg,image/png,image/webp" onChange={(e) => setAttachment(e.target.files?.[0] || null)} />
              <span className="muted small">Invoice or warranty card - PDF, JPG, PNG or WebP</span>
            </div>
          )}

          {editId && (
            <>
              {existing?.attachments?.length > 0 ? (
                existing.attachments.map((a) => (
                  <div className="comment" key={a.id}>
                    <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                      <div>
                        <b>{a.content_type === 'application/pdf' ? '📄' : '🖼️'} {a.filename}</b>{' '}
                        <span className="muted small">{sizeText(a.size)} · {a.uploaded_by_name} · {fmtDateTime(a.created_at)}</span>
                      </div>
                      <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                        <button type="button" className="secondary sm" onClick={() => openAttachment(a)}>Open</button>
                        <button type="button" className="secondary sm" onClick={() => removeAttachment(a)}>Remove</button>
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="empty">No invoice or warranty card attached yet.</div>
              )}
              <div className="field" style={{ marginTop: 10 }}>
                <label>Add attachment</label>
                <input
                  ref={attachmentInput} type="file" accept=".pdf,image/jpeg,image/png,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    if (file) addAttachmentNow(file);
                  }}
                />
                <span className="muted small">Uploads immediately - invoice or warranty card</span>
              </div>
            </>
          )}
        </div>

        <div className="row" style={{ marginBottom: 24 }}>
          <button disabled={saving}>Save</button>
          {!editId && (
            <button type="button" className="secondary" disabled={saving} onClick={(e) => save(e, true)}>
              Save &amp; Add Another
            </button>
          )}
          <button type="button" className="secondary" onClick={() => navigate('/admin/assets')}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
