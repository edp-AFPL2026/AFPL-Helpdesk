import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import { AutoCodeBadge, Breadcrumb, CurrencyInput, DepartmentSelect, ErrorBox, ImportModal, Loading, Success, downloadBlob, fmtDateTime, useFetch } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import MultiSelect from '../components/MultiSelect.jsx';
import ComboBox from '../components/ComboBox.jsx';
import { useAuth } from '../auth.jsx';

function LinkLicensesPanel({ assetType, linkIds, onChangeLinks }) {
  const { data: existing } = useFetch(() => api('/api/licenses' + qs({ limit: 500 })), []);
  const [open, setOpen] = useState(true);

  // Show every license, not just the ones that happen to be linkable right now - a license can only
  // actually be assigned to this asset if it's active, per-device scoped (per_user is assigned to the
  // person, not the device) and still has a free seat; everything else is listed but disabled, with why.
  const all = existing?.items || [];
  const items = all.map((l) => {
    const reasons = [];
    if (l.is_expired || l.status !== 'active') reasons.push('inactive/expired');
    else if (l.scope !== 'per_device') reasons.push('assigned to people, not devices');
    else if (l.available_seats <= 0) reasons.push('no seats available');
    return { ...l, linkable: reasons.length === 0, reason: reasons[0] };
  });
  const linkableCount = items.filter((l) => l.linkable).length;

  return (
    <div className="card" style={{ borderLeft: '4px solid var(--accent)', marginTop: 0, marginBottom: 0 }}>
      <div className="row spread" style={{ cursor: 'pointer', userSelect: 'none' }} onClick={() => setOpen((o) => !o)}>
        <div>
          <span style={{ fontWeight: 700 }}>🔑 Link Existing Licenses</span>
          <span className="muted small" style={{ marginLeft: 10 }}>
            {linkableCount} of {items.length} license(s) can be linked{assetType ? <> to a <b>{assetType}</b></> : null}
          </span>
        </div>
        <span className="muted" style={{ fontSize: 12 }}>{open ? '▲ Hide' : '▼ Show'}</span>
      </div>

      {open && (
        <div style={{ marginTop: 14 }}>
          {items.length === 0 ? (
            <div className="muted small">No licenses exist yet.</div>
          ) : (
            <>
              <MultiSelect
                value={linkIds}
                onChange={onChangeLinks}
                placeholder="Search licenses (e.g. Windows, ChatGPT, Claude…)"
                aria-label="Licenses to link to this asset"
              >
                {items.map((l) => (
                  <option
                    key={l.id}
                    value={l.id}
                    disabled={!l.linkable}
                    data-description={l.linkable ? `${l.publisher || '—'} · ${l.available_seats} seat(s) left` : `${l.publisher || '—'} · ${l.reason}`}
                  >
                    {l.name}
                  </option>
                ))}
              </MultiSelect>
              <div className="muted small" style={{ marginTop: 8 }}>
                Each selected license assigns one seat to this asset as soon as it's created. Licenses can also be linked later from the asset's page.
              </div>
            </>
          )}
          <Link to="/admin/licenses/new" style={{ display: 'inline-block', marginTop: 10, color: 'var(--accent)', fontWeight: 600, fontSize: 13 }}>
            + Create new license →
          </Link>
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
const SPEC_FIELD_TO_KIND = {
  cpu: 'processor', ram: 'ram_type', storage: 'storage', gpu: 'graphics', os: 'os',
  motherboard: 'motherboard', panel: 'panel_type',
};

const SPEC_SCHEMA = {
  /* ── IT Major ── */
  Desktop: [
    { key: 'cpu',         label: 'Processor',          placeholder: 'e.g. Intel Core i5-12400' },
    { key: 'motherboard', label: 'Motherboard',         placeholder: 'e.g. Asus Prime B660M-A' },
    { key: 'ram',         label: 'RAM',                 placeholder: 'e.g. 16 GB DDR4' },
    { key: 'storage',     label: 'Storage',             placeholder: 'e.g. 512 GB SSD', multi: true },
    { key: 'gpu',         label: 'Graphics',            placeholder: 'e.g. NVIDIA GTX 1650 (optional)' },
    { key: 'display',     label: 'Display',             placeholder: 'e.g. 24" FHD (if bundled)' },
  ],
  CPU: [
    { key: 'cpu',         label: 'Processor',          placeholder: 'e.g. Intel Core i5-12400' },
    { key: 'motherboard', label: 'Motherboard',         placeholder: 'e.g. Asus Prime B660M-A' },
    { key: 'ram',         label: 'RAM',                 placeholder: 'e.g. 16 GB DDR4' },
    { key: 'storage',     label: 'Storage',             placeholder: 'e.g. 512 GB SSD', multi: true },
    { key: 'gpu',         label: 'Graphics',            placeholder: 'e.g. Integrated / Discrete' },
  ],
  Laptop: [
    { key: 'cpu',     label: 'Processor',   placeholder: 'e.g. Intel Core i7-1265U' },
    { key: 'ram',     label: 'RAM',          placeholder: 'e.g. 16 GB LPDDR5' },
    { key: 'storage', label: 'Storage',      placeholder: 'e.g. 512 GB NVMe SSD', multi: true },
    { key: 'gpu',     label: 'Graphics',     placeholder: 'e.g. NVIDIA RTX 3050 / Intel Iris Xe' },
    { key: 'display', label: 'Display',      placeholder: 'e.g. 15.6" FHD IPS' },
  ],
  Server: [
    { key: 'server_type', label: 'Server Type',      placeholder: 'Select type',
      options: ['Tower', 'Rack', 'Blade'] },
    { key: 'cpu',         label: 'Processor',        placeholder: 'e.g. Intel Xeon Silver 4214R' },
    { key: 'cpu_cores',   label: 'Total Cores',      placeholder: 'e.g. 24',
      options: ['4', '6', '8', '10', '12', '16', '20', '24', '28', '32', '40', '48', '56', '64', '80', '96', '112', '128', '192', '256'] },
    { key: 'ram',         label: 'RAM Installed',    placeholder: 'e.g. 64 GB ECC DDR4' },
    { key: 'storage',     label: 'Storage',          placeholder: 'e.g. 1 TB SSD (SATA)', multi: true, withQty: true },
    { key: 'raid_levels', label: 'RAID Level',       placeholder: 'e.g. RAID 5',
      options: ['RAID 0 (Striping)', 'RAID 1 (Mirroring)', 'RAID 5 (Striping + Parity)', 'RAID 6 (Dual Parity)', 'RAID 10 (Stripe + Mirror)', 'RAID 50', 'RAID 60', 'No RAID (JBOD)'] },
    { key: 'raid',        label: 'RAID Controller',  placeholder: 'e.g. HP Smart Array P408i-a',
      options: [
        'No RAID Controller',
        'Onboard RAID (Software)',
        'Dell PERC H330',
        'Dell PERC H730P',
        'Dell PERC H740P',
        'Dell PERC H755',
        'Dell PERC H840',
        'HP Smart Array P408i-a',
        'HP Smart Array P416ie-m',
        'HP Smart Array P816i-a',
        'HPE MR216i-o',
        'LSI MegaRAID 9460-16i',
        'LSI MegaRAID 9560-16i',
        'Broadcom MegaRAID 9560-8i',
        'Adaptec SmartRAID 3154-16i',
        'Lenovo ThinkSystem RAID 940-8i',
      ] },
    { key: 'network',     label: 'Network Ports',    placeholder: 'e.g. 4 × 1GbE LOM',
      options: [
        '2 × 1GbE (Onboard)',
        '4 × 1GbE (Onboard)',
        '2 × 10GbE (Onboard)',
        '4 × 10GbE (Onboard)',
        '2 × 25GbE SFP28',
        '2 × 40GbE QSFP+',
        '2 × 100GbE QSFP28',
        '1GbE LOM 4-Port',
        '10GbE LOM 2-Port',
        'Dual-Port 10GbE NIC',
        'Quad-Port 1GbE NIC',
        'Dual-Port 25GbE NIC',
      ] },
    { key: 'gpu',         label: 'Graphics / GPU',   placeholder: 'e.g. NVIDIA Tesla T4 / None',
      options: ['None (Integrated)', 'NVIDIA Tesla T4', 'NVIDIA Tesla T4 16GB', 'NVIDIA A10', 'NVIDIA A30', 'NVIDIA A100 40GB', 'NVIDIA A100 80GB', 'NVIDIA H100', 'AMD Instinct MI210', 'Intel Data Center GPU Flex 140'] },
    { key: 'mgmt',        label: 'Remote Management', placeholder: 'e.g. iDRAC9 Enterprise',
      options: [
        'iDRAC9 Basic (Dell)',
        'iDRAC9 Express (Dell)',
        'iDRAC9 Enterprise (Dell)',
        'iDRAC9 Datacenter (Dell)',
        'iLO 5 Standard (HPE)',
        'iLO 5 Advanced (HPE)',
        'iLO 6 Standard (HPE)',
        'iLO 6 Advanced (HPE)',
        'XClarity Controller (Lenovo)',
        'iRMC S6 (Fujitsu)',
        'AMT (Intel)',
        'IPMI 2.0',
        'None',
      ] },
  ],
  Monitor: [
    { key: 'size',         label: 'Screen Size',    placeholder: 'e.g. 24"' },
    { key: 'resolution',   label: 'Resolution',     placeholder: 'e.g. 1920 × 1080',
      options: ['1366 × 768 (HD)', '1920 × 1080 (Full HD)', '2560 × 1440 (QHD)', '3840 × 2160 (4K UHD)'] },
    { key: 'panel',        label: 'Panel Type',     placeholder: 'e.g. IPS',
      options: ['IPS', 'VA', 'TN', 'OLED', 'QLED', 'Mini-LED'] },
    { key: 'refresh_rate', label: 'Refresh Rate',   placeholder: 'e.g. 75 Hz',
      options: ['60 Hz', '75 Hz', '100 Hz', '120 Hz', '144 Hz', '165 Hz', '240 Hz'] },
    { key: 'ports',        label: 'Ports',          placeholder: 'e.g. HDMI, DisplayPort, VGA',
      options: ['HDMI', 'DisplayPort', 'VGA', 'HDMI + VGA', 'HDMI + DisplayPort', 'HDMI + DisplayPort + VGA', 'USB-C', 'USB-C + HDMI'] },
  ],
  Printer: [
    { key: 'print_tech',   label: 'Print Technology', placeholder: 'e.g. Laser',
      options: ['Laser', 'Inkjet', 'Dot Matrix', 'Thermal', 'LED'] },
    { key: 'color',        label: 'Color / Mono',     placeholder: 'e.g. Color',
      options: ['Color', 'Monochrome', 'Color + Mono'] },
    { key: 'print_speed',  label: 'Print Speed',      placeholder: 'e.g. 30 ppm' },
    { key: 'max_paper',    label: 'Max Paper Size',   placeholder: 'e.g. A4',
      options: ['A3', 'A4', 'A5', 'Letter', 'Legal', 'A3+'] },
    { key: 'duplex',       label: 'Duplex',           placeholder: 'e.g. Auto duplex',
      options: ['Auto duplex', 'Manual duplex', 'Simplex only'] },
    { key: 'connectivity', label: 'Connectivity',     placeholder: 'e.g. USB, LAN, Wi-Fi',
      options: ['USB', 'LAN (Ethernet)', 'Wi-Fi', 'USB + LAN', 'USB + Wi-Fi', 'USB + LAN + Wi-Fi', 'Bluetooth', 'NFC'] },
  ],
  Scanner: [
    { key: 'scan_speed',   label: 'Scan Speed',         placeholder: 'e.g. 40 ppm' },
    { key: 'resolution',   label: 'Optical Resolution', placeholder: 'e.g. 600 dpi',
      options: ['300 dpi', '600 dpi', '1200 dpi', '2400 dpi', '4800 dpi'] },
    { key: 'max_paper',    label: 'Max Paper Size',     placeholder: 'e.g. A4',
      options: ['A3', 'A4', 'A5', 'Letter', 'Legal'] },
    { key: 'adf',          label: 'ADF Capacity',       placeholder: 'e.g. 50 sheets' },
    { key: 'connectivity', label: 'Connectivity',       placeholder: 'e.g. USB 3.0, Wi-Fi',
      options: ['USB 2.0', 'USB 3.0', 'Wi-Fi', 'USB + Wi-Fi', 'LAN (Ethernet)', 'USB + LAN'] },
  ],
  Router: [
    { key: 'ports',      label: 'Ports',          placeholder: 'e.g. 4 × GbE LAN + 1 × WAN' },
    { key: 'wifi',       label: 'Wi-Fi Standard', placeholder: 'e.g. Wi-Fi 6 (802.11ax)',
      options: ['Wi-Fi 4 (802.11n)', 'Wi-Fi 5 (802.11ac)', 'Wi-Fi 6 (802.11ax)', 'Wi-Fi 6E', 'No Wi-Fi'] },
    { key: 'throughput', label: 'Throughput',     placeholder: 'e.g. 1800 Mbps' },
    { key: 'firmware',   label: 'Firmware',       placeholder: 'e.g. v2.1.4' },
    { key: 'ip',         label: 'IP Address',     placeholder: 'e.g. 192.168.1.1' },
  ],
  Switch: [
    { key: 'ports',    label: 'No. of Ports',        placeholder: 'e.g. 24 × GbE, 2 × SFP' },
    { key: 'managed',  label: 'Managed / Unmanaged', placeholder: 'e.g. Managed L2',
      options: ['Managed L2', 'Managed L3', 'Smart / Web-managed', 'Unmanaged'] },
    { key: 'capacity', label: 'Switching Capacity',  placeholder: 'e.g. 56 Gbps' },
    { key: 'vlan',     label: 'VLAN Support',        placeholder: 'e.g. Yes, 802.1Q',
      options: ['Yes, 802.1Q', 'No'] },
    { key: 'ip',       label: 'Management IP',       placeholder: 'e.g. 192.168.0.100' },
  ],
  Projector: [
    { key: 'lumens',      label: 'Brightness',        placeholder: 'e.g. 3500 ANSI lumens' },
    { key: 'resolution',  label: 'Native Resolution', placeholder: 'e.g. 1920 × 1080',
      options: ['800 × 600 (SVGA)', '1024 × 768 (XGA)', '1280 × 800 (WXGA)', '1920 × 1080 (Full HD)', '3840 × 2160 (4K)'] },
    { key: 'throw',       label: 'Throw Ratio',       placeholder: 'e.g. 1.5–1.9 : 1' },
    { key: 'lamp',        label: 'Lamp Life',         placeholder: 'e.g. 4000 hrs (normal mode)' },
    { key: 'connectivity',label: 'Connectivity',      placeholder: 'e.g. HDMI, VGA, USB',
      options: ['HDMI', 'VGA', 'HDMI + VGA', 'HDMI + VGA + USB', 'HDMI + USB-C', 'Wireless (Wi-Fi)'] },
  ],
  Phone: [
    { key: 'cpu',      label: 'Processor',placeholder: 'e.g. Snapdragon 695' },
    { key: 'ram',      label: 'RAM',      placeholder: 'e.g. 6 GB' },
    { key: 'storage',  label: 'Storage',  placeholder: 'e.g. 128 GB', multi: true },
    { key: 'sim',      label: 'SIM',      placeholder: 'e.g. Dual SIM (nano)' },
    { key: 'imei',     label: 'IMEI',     placeholder: 'e.g. 356938035643809' },
  ],
  Tablet: [
    { key: 'cpu',      label: 'Processor',placeholder: 'e.g. Apple A15 Bionic' },
    { key: 'ram',      label: 'RAM',      placeholder: 'e.g. 8 GB' },
    { key: 'storage',  label: 'Storage',  placeholder: 'e.g. 256 GB', multi: true },
    { key: 'display',  label: 'Display',  placeholder: 'e.g. 10.9" Liquid Retina' },
  ],

  /* ── Office Equipment ── */
  AC: [
    { key: 'capacity',    label: 'Cooling Capacity', placeholder: 'e.g. 1.5 ton',
      options: ['0.75 ton', '1 ton', '1.5 ton', '2 ton', '2.5 ton', '3 ton', '5 ton'] },
    { key: 'ac_type',     label: 'Type',             placeholder: 'e.g. Split',
      options: ['Split', 'Cassette', 'Window', 'Tower / Floor Standing', 'Ductable', 'Portable'] },
    { key: 'energy_star', label: 'Energy Rating',    placeholder: 'e.g. 5 Star BEE',
      options: ['1 Star BEE', '2 Star BEE', '3 Star BEE', '4 Star BEE', '5 Star BEE'] },
    { key: 'refrigerant', label: 'Refrigerant',      placeholder: 'e.g. R-32',
      options: ['R-22', 'R-32', 'R-410A', 'R-134a', 'R-290'] },
    { key: 'power',       label: 'Power Input',      placeholder: 'e.g. 1.5 kW' },
  ],
  UPS: [
    { key: 'kva',         label: 'KVA Rating',    placeholder: 'e.g. 10 KVA' },
    { key: 'kw',          label: 'Power (kW)',    placeholder: 'e.g. 8 kW' },
    { key: 'battery',     label: 'Battery Type',  placeholder: 'e.g. VRLA',
      options: ['VRLA (Sealed Lead Acid)', 'Lithium-ion', 'Li-Fe (LiFePO4)', 'Nickel Cadmium (NiCd)'] },
    { key: 'backup',      label: 'Backup Time',   placeholder: 'e.g. 30 min at full load' },
    { key: 'input_v',     label: 'Input Voltage', placeholder: 'e.g. 220–240 V',
      options: ['100–120 V', '200–240 V', '220–240 V', '380–415 V (3-phase)'] },
    { key: 'phases',      label: 'Phases',        placeholder: 'e.g. Single phase',
      options: ['Single phase', 'Three phase'] },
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
    { key: 'alloy', label: 'Suitable Alloy', placeholder: 'e.g. Aluminium A380',
      options: ['Aluminium Alloy (A380)', 'Aluminium Alloy (ADC12)', 'Aluminium Alloy (A360)', 'Aluminium Alloy (LM6)', 'Zinc Alloy (Zamak 3)', 'Zinc Alloy (Zamak 5)', 'Zinc Alloy (Zamak 7)', 'Magnesium Alloy (AZ91D)', 'Magnesium Alloy (AM60B)', 'Copper / Brass Alloy', 'Lead Alloy', 'Tin Alloy'] },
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
    { key: 'alloy', label: 'Suitable Alloy', placeholder: 'e.g. Aluminium A380',
      options: ['Aluminium Alloy (A380)', 'Aluminium Alloy (ADC12)', 'Aluminium Alloy (A360)', 'Aluminium Alloy (LM6)', 'Zinc Alloy (Zamak 3)', 'Zinc Alloy (Zamak 5)', 'Magnesium Alloy (AZ91D)', 'Copper / Brass Alloy'] },
  ],
  GDC: [
    { key: 'mold_capacity', label: 'Mold Capacity',       placeholder: 'e.g. 50 kg' },
    { key: 'tilt_angle',    label: 'Tilt Angle Range',    placeholder: 'e.g. 0°–90°' },
    { key: 'op_temp',       label: 'Operating Temp.',     placeholder: 'e.g. 650–720 °C' },
    { key: 'mold_material', label: 'Mold Material',       placeholder: 'e.g. H13 Tool Steel' },
    { key: 'cycle_time',    label: 'Avg Cycle Time',      placeholder: 'e.g. 120 sec' },
    { key: 'control_system',label: 'Control System',      placeholder: 'e.g. Manual / Semi-auto / Auto' },
    { key: 'power_kw',      label: 'Power Consumption',   placeholder: 'e.g. 15 kW' },
    { key: 'alloy', label: 'Suitable Alloy', placeholder: 'e.g. Aluminium A380',
      options: ['Aluminium Alloy (A380)', 'Aluminium Alloy (LM6)', 'Zinc Alloy (Zamak 3)', 'Copper / Brass Alloy', 'Cast Iron', 'Steel Alloy'] },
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

/* Classify a value's platform — mirrors the same logic in AssetSpecMaster */
function getSpecPlatform(val) {
  const v = (val || '').toLowerCase();
  if (v.includes('macos') || v.includes('ipados') || v.startsWith('apple ') || /apple\s+[am]\d/.test(v)) return 'mac';
  if (v.startsWith('ios ') || v === 'ios') return 'mac';
  if (v.includes('android') || v.includes('snapdragon') || v.includes('mediatek') ||
      v.includes('dimensity') || v.includes('exynos') || v.includes('kirin') ||
      v.includes('helio') || v.includes('unisoc')) return 'android';
  return 'windows';
}

/* Brand-specific NON-MASTER overrides (display sizes, battery — not stored in AssetSpec master).
   OS, Processor, RAM and Storage are driven by the master (filtered by platform) instead. */
const BRAND_DISPLAY_OVERRIDES = {
  apple: {
    Laptop: {
      display: ['13" Retina', '13.3" Retina', '13.6" Liquid Retina',
                '14.2" Liquid Retina XDR', '15.3" Liquid Retina', '16.2" Liquid Retina XDR'],
      battery: ['38.9 Wh', '49.9 Wh', '52.6 Wh', '58.2 Wh', '66.5 Wh', '70 Wh', '72.4 Wh', '100 Wh'],
    },
    Tablet: {
      display: ['8.3" Liquid Retina', '10.9" Liquid Retina', '11" Liquid Retina',
                '11" Ultra Retina XDR', '12.9" Liquid Retina XDR', '13" Ultra Retina XDR'],
    },
  },
};

/* Derive master-driven suggestions for a spec field, filtered by brand platform.
   specValuesByKind is passed in from the fetch result.
   Returns null when no filtering should apply (caller falls back to field.options / full master). */
function brandMasterSuggestions(brandKey, resolvedType, fieldKey, specValuesByKind) {
  if (brandKey !== 'apple') return null;

  const platform = (() => {
    if (['Laptop', 'Desktop', 'CPU', 'Server'].includes(resolvedType)) return 'mac';
    if (resolvedType === 'Phone') return 'mac';   // iOS
    if (resolvedType === 'Tablet') return 'mac';  // iPadOS
    return null;
  })();
  if (!platform) return null;

  const kind = { cpu: 'processor', ram: 'ram_type', storage: 'storage' }[fieldKey];
  if (!kind) return null;

  const all = specValuesByKind[kind] || [];

  if (kind === 'processor') {
    // Show only Mac-platform processors from master
    return all.filter((v) => getSpecPlatform(v) === 'mac');
  }
  if (kind === 'ram_type') {
    // For Apple: prefer Apple Unified Memory; fall back to all if none seeded yet
    const apple = all.filter((v) => v.toLowerCase().includes('apple'));
    return apple.length > 0 ? apple : all;
  }
  if (kind === 'storage') {
    // SSD values are shared; show all SSD entries, exclude plain HDD labels
    return all.filter((v) => v.toLowerCase().includes('ssd') || v.match(/^\d+ (gb|tb)$/i));
  }
  return null;
}

/* OS options for the OS Name ComboBox: when brand is Apple, show only Mac-platform OS from master */
function brandMasterOsOptions(brandKey, resolvedType, specValuesByKind) {
  if (brandKey !== 'apple') return null;
  const all = specValuesByKind.os || [];
  const platform = resolvedType === 'Phone' ? 'ios'
    : resolvedType === 'Tablet' ? 'ipados'
    : 'macos';
  const filtered = all.filter((v) => {
    const lv = v.toLowerCase();
    if (platform === 'ios')    return lv.startsWith('ios');
    if (platform === 'ipados') return lv.startsWith('ipados');
    return lv.startsWith('macos');
  });
  // Fall back to all Mac-platform OS if specific filter returns nothing
  return filtered.length > 0 ? filtered : all.filter((v) => getSpecPlatform(v) === 'mac');
}

/* Which asset types show OS / License key fields */
const SHOW_OS_LICENSE = new Set(['Desktop', 'CPU', 'Laptop', 'Server', 'Phone', 'Tablet']);

/* Brands relevant to Phone / Tablet — other IT brands are hidden when these types are selected */
const PHONE_TABLET_BRANDS = new Set([
  'Apple', 'Samsung', 'Sony', 'Google', 'Asus', 'Lenovo',
  'Xiaomi', 'OnePlus', 'Realme', 'Oppo', 'Vivo',
  'Motorola', 'Nokia', 'Huawei', 'LG', 'HTC',
  'Nothing', 'iQOO', 'Poco', 'BlackBerry', 'Microsoft',
]);

/* Asset types that have a type-specific import template with individual spec columns */
const TYPES_WITH_SPEC = new Set([
  'Desktop','CPU','Laptop','Server','Monitor','Printer','Scanner','Router','Switch','Projector','Phone','Tablet',
  'AC','UPS','HDPC Machine','LPDC Machine','GDC','VMC','HMC',
]);

/* Parse stored specs — returns structured object (from JSON) or null for legacy free-text */
function parseSpecs(raw) {
  if (!raw) return {};
  try { const v = JSON.parse(raw); return (v && typeof v === 'object' && !Array.isArray(v)) ? v : null; }
  catch { return null; }  // null = legacy free-text, show in fallback textarea
}

/* Serialize structured spec fields → compact JSON, or null if all blank.
   Multi-entry fields (arrays) are joined with STORAGE_SEP before saving. */
function serializeSpecs(fields) {
  const filled = {};
  for (const [k, v] of Object.entries(fields)) {
    if (Array.isArray(v)) {
      const joined = v.filter((s) => s && s.trim()).join(' + ');
      if (joined) filled[k] = joined;
    } else if (v && v.trim()) {
      filled[k] = v;
    }
  }
  return Object.keys(filled).length ? JSON.stringify(filled) : null;
}

/* Multi-entry storage: stored as "512 GB SSD + 1 TB HDD" in specFields */
const STORAGE_SEP = ' + ';
function storageToEntries(val) {
  if (!val) return [''];
  const parts = val.split(STORAGE_SEP).map((s) => s.trim()).filter(Boolean);
  return parts.length ? parts : [''];
}
function entriesToStorage(arr) {
  return arr.filter((s) => s.trim()).join(STORAGE_SEP) || '';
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
  asset_group: '', type: '', type_other: '', brand: '', brand_other: '', model: '', serial_number: '', sap_product_code: '', status: 'in_store',
  purchase_date: '', invoice_no: '', purchase_cost: '', warranty_start: '', warranty_end: '', warranty_reminder_days: '', warranty_reminder_emails: '',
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
  const { data: specOptions } = useFetch(() => api('/api/asset-specs'), []);
  const { data: brandOptions } = useFetch(() => api('/api/asset-brands'), []);
  const specValuesByKind = {};
  (specOptions || []).forEach((o) => { (specValuesByKind[o.kind] ??= []).push(o.value); });
  // Sort kinds whose values start with a number numerically (e.g. "2 GB" < "12 GB" < "128 GB")
  ['ram_type', 'storage'].forEach((k) => {
    specValuesByKind[k]?.sort((a, b) => parseFloat(a) - parseFloat(b));
  });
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
  const [linkLicenseIds, setLinkLicenseIds] = useState([]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const downloadTemplate = async () => {
    try {
      const group = f.asset_group || 'it_major';
      const type  = f.type && f.type !== 'Other' ? f.type : null;
      let url, filename;
      if (type && TYPES_WITH_SPEC.has(type)) {
        url      = `/api/assets/import-template?type=${encodeURIComponent(type)}`;
        filename = `asset-import-${type.toLowerCase().replace(/ /g, '-')}.xlsx`;
      } else {
        url      = `/api/assets/import-template?group=${encodeURIComponent(group)}`;
        filename = `asset-import-${group}.xlsx`;
      }
      downloadBlob(await api(url, { blob: true }), filename);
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
        brand: existing.brand || '', brand_other: '', model: existing.model || '',
        serial_number: existing.serial_number || '', sap_product_code: existing.sap_product_code || '',
        status: existing.status,
        purchase_date: existing.purchase_date || '', invoice_no: existing.invoice_no || '',
        purchase_cost: existing.purchase_cost ?? '', warranty_start: existing.warranty_start || '',
        warranty_end: existing.warranty_end || '', warranty_reminder_days: existing.warranty_reminder_days || '',
        warranty_reminder_emails: existing.warranty_reminder_emails || '',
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
    brand: (f.brand === 'Other' ? f.brand_other.trim() : f.brand) || null, model: f.model || null, serial_number: f.serial_number || null,
    sap_product_code: f.sap_product_code.trim(),
    purchase_date: f.purchase_date || null, invoice_no: f.invoice_no || null,
    purchase_cost: f.purchase_cost === '' ? null : Number(f.purchase_cost),
    warranty_start: f.warranty_start || null, warranty_end: f.warranty_end || null,
    warranty_reminder_days: f.warranty_reminder_days || null,
    warranty_reminder_emails: f.warranty_reminder_emails || null,
    department: f.department || null, location: f.location || null,
    specs: (SPEC_SCHEMA[f.type === 'Other' ? '' : f.type] ? serializeSpecs(f.specFields) : f.specs || null),
    os_name: f.os_name || null, license_key: f.license_key || null, notes: f.notes || null,
  });

  const resetForAnother = () => {
    setF(EMPTY);
    setAttachment(null);
    setLinkLicenseIds([]);
    if (attachmentInput.current) attachmentInput.current.value = '';
  };

  const save = async (e, addAnother = false) => {
    e.preventDefault();
    setMsg({ error: '', ok: '' });
    setSaving(true);
    try {
      let linkFailures = 0;
      if (editId) {
        await api(`/api/assets/${editId}`, { method: 'PATCH', json: basePayload() });
      } else {
        const form = new FormData();
        const payload = { ...basePayload(), status: f.status };
        Object.entries(payload).forEach(([k, v]) => {
          if (v !== null && v !== undefined) form.append(k, v);
        });
        if (attachment) form.append('file', attachment);
        const created = await api('/api/assets/create-with-attachment', { method: 'POST', form });
        for (const licId of linkLicenseIds) {
          try {
            await api(`/api/licenses/${licId}/assign`, { method: 'POST', json: { asset_id: created.id } });
          } catch {
            linkFailures += 1;
          }
        }
      }
      const linkNote = linkLicenseIds.length
        ? (linkFailures ? ` (${linkLicenseIds.length - linkFailures}/${linkLicenseIds.length} license(s) linked)` : ' with license(s) linked')
        : '';
      if (addAnother) {
        resetForAnother();
        setMsg({ error: '', ok: `Asset added${linkNote}. Add another below.` });
      } else {
        navigate('/admin/assets', { state: { toast: `${editId ? 'Asset updated' : 'Asset added'}${linkNote}` } });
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
            <button type="button" className="secondary sm" onClick={downloadTemplate}
              title={f.type && f.type !== 'Other' && TYPES_WITH_SPEC.has(f.type)
                ? `Download ${f.type}-specific template with individual spec columns`
                : `Download ${ASSET_GROUPS.find((g) => g.key === f.asset_group)?.label || 'asset'} import template`}>
              ⬇ Template{f.type && f.type !== 'Other' && TYPES_WITH_SPEC.has(f.type)
                ? ` (${f.type})`
                : f.asset_group ? ` (${ASSET_GROUPS.find((g) => g.key === f.asset_group)?.label || ''})` : ''}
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
                    <ComboBox
                      value={f.brand}
                      onChange={(e) => setF({ ...f, brand: e.target.value, brand_other: '' })}
                      options={[
                        ...(brandOptions || [])
                          .filter((b) => !selectedGroup || b.asset_category === selectedGroup.category || b.asset_category === 'all')
                          .filter((b) => !['Phone', 'Tablet'].includes(f.type) || PHONE_TABLET_BRANDS.has(b.value))
                          .map((b) => b.value),
                        ...(['Phone', 'Tablet', 'Server'].includes(f.type) || selectedGroup?.key === 'non_it_machine' ? ['Other'] : []),
                      ]}
                      placeholder={
                        f.type === 'Phone'  ? 'e.g. Apple, Samsung, OnePlus' :
                        f.type === 'Tablet' ? 'e.g. Apple, Samsung, Lenovo'  :
                        f.type === 'Server' ? 'e.g. Dell, HP, Lenovo, IBM'   :
                        selectedGroup?.key === 'non_it_machine' ? 'e.g. Buhler, Toshiba, Frech' :
                        'e.g. Dell, Lenovo, HP'
                      }
                    />
                    {f.brand === 'Other' && (['Phone', 'Tablet', 'Server'].includes(f.type) || selectedGroup?.key === 'non_it_machine') && (
                      <input
                        value={f.brand_other}
                        onChange={(e) => setF({ ...f, brand_other: e.target.value })}
                        placeholder="Enter brand name"
                        required
                        maxLength={80}
                        style={{ marginTop: 6 }}
                      />
                    )}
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
                <div className="grid3">
                  <div className="field">
                    <label>SAP product code <span className="muted small">(optional)</span></label>
                    <input value={f.sap_product_code} onChange={set('sap_product_code')} />
                  </div>
                </div>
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
          <LinkLicensesPanel assetType={f.type} linkIds={linkLicenseIds} onChangeLinks={setLinkLicenseIds} />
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
                <>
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
                  <div className="grid2" style={{ marginTop: 8 }}>
                    <div className="field">
                      <label>Reminder days before expiry</label>
                      <input
                        type="text"
                        value={f.warranty_reminder_days}
                        onChange={set('warranty_reminder_days')}
                        placeholder="e.g. 60,30,15,7"
                      />
                      <small style={{ display: 'block', color: 'var(--muted)', marginTop: 3 }}>
                        Comma-separated. Only applies when an expiry date is set.
                      </small>
                    </div>
                    <div className="field">
                      <label>Reminder email addresses</label>
                      <input
                        type="text"
                        value={f.warranty_reminder_emails}
                        onChange={set('warranty_reminder_emails')}
                        placeholder="it@example.com, manager@example.com"
                      />
                      <small style={{ display: 'block', color: 'var(--muted)', marginTop: 3 }}>
                        Extra recipients. Admins are always notified.
                      </small>
                    </div>
                  </div>
                </>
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
          // Brand-driven master filtering
          const brandKey = (f.brand || '').trim().toLowerCase();
          const brandDisplayOverrides = BRAND_DISPLAY_OVERRIDES[brandKey]?.[resolvedType] || {};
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
                    <ComboBox
                      value={f.os_name}
                      onChange={set('os_name')}
                      options={brandMasterOsOptions(brandKey, resolvedType, specValuesByKind) || specValuesByKind.os || []}
                      placeholder={brandKey === 'apple' ? (resolvedType === 'Phone' ? 'e.g. iOS 18' : resolvedType === 'Tablet' ? 'e.g. iPadOS 18' : 'e.g. macOS Sonoma 14') : 'e.g. Windows 11 Pro'}
                      maxLength={120}
                    />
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
                  {schema.map((field) => {
                    const kind = SPEC_FIELD_TO_KIND[field.key];
                    // Priority: brand-driven master filter > display-only overrides > hardcoded field options > full master
                    const baseSuggestions =
                      brandMasterSuggestions(brandKey, resolvedType, field.key, specValuesByKind) ||
                      brandDisplayOverrides[field.key] ||
                      field.options ||
                      (kind ? (specValuesByKind[kind] || []) : []);
                    // Append "Other" to any field that has suggestions (so the user can type a custom value)
                    const suggestions = baseSuggestions.length > 0
                      ? [...baseSuggestions, 'Other']
                      : baseSuggestions;

                    if (field.multi) {
                      /* State stores an actual string[] for multi fields; only serialised to "A + B" at save time.
                         When loading a saved asset the value is a plain string, so convert it here. */
                      const raw = f.specFields[field.key];
                      const entries = Array.isArray(raw) ? raw : storageToEntries(raw || '');
                      const updateEntry = (idx, val) => {
                        const next = [...entries];
                        next[idx] = val;
                        setF((prev) => ({ ...prev, specFields: { ...prev.specFields, [field.key]: next } }));
                      };
                      const removeEntry = (idx) => {
                        const next = entries.filter((_, i) => i !== idx);
                        setF((prev) => ({ ...prev, specFields: { ...prev.specFields, [field.key]: next.length ? next : [''] } }));
                      };
                      const addEntry = () => {
                        setF((prev) => ({ ...prev, specFields: { ...prev.specFields, [field.key]: [...entries, ''] } }));
                      };
                      /* withQty: entry stored as "4 × 1 TB SSD" — parse qty prefix if present */
                      const parseQty = (entry) => {
                        const m = (entry || '').match(/^(\d+)\s*[×x]\s*([\s\S]*)$/);
                        return m ? { qty: m[1], desc: m[2] } : { qty: '', desc: entry || '' };
                      };
                      const buildQtyEntry = (qty, desc) => qty ? `${qty} × ${desc}` : desc;
                      return (
                        <div className="field" key={field.key} style={{ gridColumn: entries.length > 1 ? 'span 2' : undefined }}>
                          <label>{field.label}</label>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            {entries.map((entry, idx) => {
                              const { qty, desc } = field.withQty ? parseQty(entry) : { qty: '', desc: entry };
                              return (
                              <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                  {field.withQty && (
                                    <>
                                      <input
                                        type="number"
                                        min="1"
                                        value={qty}
                                        onChange={(e) => updateEntry(idx, buildQtyEntry(e.target.value, desc))}
                                        placeholder="Qty"
                                        style={{ width: 64, flexShrink: 0, textAlign: 'center' }}
                                      />
                                      <span style={{ color: 'var(--muted)', flexShrink: 0, fontSize: '1rem' }}>×</span>
                                    </>
                                  )}
                                  <div style={{ flex: 1 }}>
                                    {suggestions.length > 0 ? (
                                      <ComboBox
                                        value={field.withQty ? desc : entry}
                                        onChange={(e) => field.withQty
                                          ? updateEntry(idx, buildQtyEntry(qty, e.target.value))
                                          : updateEntry(idx, e.target.value)}
                                        options={suggestions}
                                        placeholder={field.placeholder}
                                        maxLength={120}
                                      />
                                    ) : (
                                      <input
                                        value={field.withQty ? desc : entry}
                                        onChange={(e) => field.withQty
                                          ? updateEntry(idx, buildQtyEntry(qty, e.target.value))
                                          : updateEntry(idx, e.target.value)}
                                        placeholder={field.placeholder}
                                        maxLength={120}
                                      />
                                    )}
                                  </div>
                                  {entries.length > 1 && (
                                    <button
                                      type="button"
                                      className="secondary sm"
                                      onClick={() => removeEntry(idx)}
                                      title="Remove this drive"
                                      style={{ padding: '0 10px', flexShrink: 0 }}
                                    >
                                      ✕
                                    </button>
                                  )}
                                </div>
                                {(field.withQty ? desc : entry) === 'Other' && (
                                  <input
                                    autoFocus
                                    placeholder={`Enter custom ${field.label.toLowerCase()}…`}
                                    maxLength={120}
                                    onChange={(e) => { if (e.target.value) updateEntry(idx, field.withQty ? buildQtyEntry(qty, e.target.value) : e.target.value); }}
                                    style={{ marginLeft: 0 }}
                                  />
                                )}
                              </div>
                              );
                            })}
                            <button
                              type="button"
                              className="secondary sm"
                              onClick={addEntry}
                              style={{ alignSelf: 'flex-start', marginTop: 2 }}
                            >
                              + Add another drive
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div className="field" key={field.key}>
                        <label>{field.label}</label>
                        {suggestions.length > 0 ? (
                          <>
                            <ComboBox
                              value={f.specFields[field.key] || ''}
                              onChange={(e) => setF((prev) => ({
                                ...prev,
                                specFields: { ...prev.specFields, [field.key]: e.target.value },
                              }))}
                              options={suggestions}
                              placeholder={field.placeholder}
                              maxLength={120}
                            />
                            {f.specFields[field.key] === 'Other' && (
                              <input
                                autoFocus
                                placeholder={`Enter custom ${field.label.toLowerCase()}…`}
                                maxLength={120}
                                style={{ marginTop: 6 }}
                                onChange={(e) => {
                                  if (e.target.value) setF((prev) => ({
                                    ...prev,
                                    specFields: { ...prev.specFields, [field.key]: e.target.value },
                                  }));
                                }}
                              />
                            )}
                          </>
                        ) : (
                          <input
                            value={f.specFields[field.key] || ''}
                            onChange={(e) => setF((prev) => ({
                              ...prev,
                              specFields: { ...prev.specFields, [field.key]: e.target.value },
                            }))}
                            placeholder={field.placeholder}
                            maxLength={120}
                          />
                        )}
                      </div>
                    );
                  })}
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
