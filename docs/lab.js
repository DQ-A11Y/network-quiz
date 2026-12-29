(() => {
  'use strict';

  const STORAGE_KEY = 'netlab_topology_v1';
  const TYPE_LABEL = { router: '路由器', switch: '交换机', pc: 'PC', server: '服务器' };
  const LINK_LABEL = { auto: 'Auto', copper: 'Copper', serial: 'Serial' };

  const state = {
    devices: [],
    links: [],
    nextId: 1,
    nextCounts: { router: 0, switch: 0, pc: 0, server: 0 },
    title: '新建拓扑',
    tool: 'select',
    linkType: 'auto',
    selectedDevice: null,
    selectedLink: null,
    pendingLink: null,
    drag: null,
    toastTimer: null,
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function toast(message) {
    const el = $('#labToast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  function newId(prefix) {
    return `${prefix}${state.nextId++}`;
  }

  function defaultName(type) {
    state.nextCounts[type] = (state.nextCounts[type] || 0) + 1;
    if (type === 'router') return `AR${state.nextCounts[type]}`;
    if (type === 'switch') return `LSW${state.nextCounts[type]}`;
    if (type === 'pc') return `PC${state.nextCounts[type]}`;
    return `Server${state.nextCounts[type]}`;
  }

  function initDevice(type, x, y, name) {
    const device = {
      id: newId('dev'),
      type,
      name: name || defaultName(type),
      x,
      y,
      running: true,
      ip: '',
      mask: '',
      gateway: '',
      interfaces: {},
      vlans: type === 'switch' ? { '1': { ports: [] } } : {},
      routes: [],
      cli: { mode: type === 'pc' || type === 'server' ? 'pc' : 'user', iface: null, vlan: null, output: [], history: [] },
    };
    const banner = type === 'pc' || type === 'server'
      ? `NetLab ${TYPE_LABEL[type]} ${device.name}\n输入 help 查看命令，ipconfig 查看地址\n`
      : `NetLab ${TYPE_LABEL[type]} ${device.name}\n输入 help 查看可用命令\n`;
    device.cli.output.push({ text: banner, cls: 'muted' });
    return device;
  }

  function createDevice(type, x, y, name) {
    const device = initDevice(type, x, y, name);
    state.devices.push(device);
    selectDevice(device.id);
    persist();
    renderAll();
    toast(`已添加${TYPE_LABEL[type]} ${device.name}`);
    return device;
  }

  function deviceById(id) {
    return state.devices.find((d) => d.id === id);
  }

  function linkById(id) {
    return state.links.find((l) => l.id === id);
  }

  function usedPorts(deviceId) {
    const set = new Set();
    state.links.forEach((l) => {
      if (l.a === deviceId) set.add(l.aPort);
      if (l.b === deviceId) set.add(l.bPort);
    });
    return set;
  }

  function portCandidates(device, linkType) {
    if (linkType === 'serial') {
      if (device.type !== 'router') return [];
      return Array.from({ length: 8 }, (_, i) => `Serial${Math.floor(i / 4)}/0/${i % 4}`);
    }
    if (device.type === 'router') return Array.from({ length: 12 }, (_, i) => `GE0/0/${i}`);
    if (device.type === 'switch') return Array.from({ length: 48 }, (_, i) => `GE0/0/${i + 1}`);
    return ['eth0', 'eth1', 'eth2', 'eth3'];
  }

  function freePort(device, linkType) {
    const used = usedPorts(device.id);
    return portCandidates(device, linkType).find((p) => !used.has(p)) || null;
  }

  function ensureInterface(device, port, linkType) {
    if (!device.interfaces) device.interfaces = {};
    if (!device.interfaces[port]) {
      device.interfaces[port] = {
        ip: '',
        mask: '255.255.255.0',
        shutdown: false,
        linkType: linkType === 'serial' ? 'serial' : 'copper',
        accessVlan: 1,
        trunkVlans: [],
      };
    }
    return device.interfaces[port];
  }

  function addLink(aId, bId, requestedType = 'auto', silent = false) {
    if (!aId || !bId || aId === bId) {
      if (!silent) toast('不能连接同一台设备');
      return null;
    }
    const a = deviceById(aId);
    const b = deviceById(bId);
    if (!a || !b) return null;
    let type = requestedType;
    if (type === 'auto') type = a.type === 'router' && b.type === 'router' ? 'serial' : 'copper';
    if (type === 'serial' && (a.type !== 'router' || b.type !== 'router')) {
      if (!silent) toast('Serial 仅支持路由器之间连接');
      return null;
    }
    const aPort = freePort(a, type);
    const bPort = freePort(b, type);
    if (!aPort || !bPort) {
      if (!silent) toast('设备没有可用端口');
      return null;
    }
    const link = {
      id: newId('link'),
      a: a.id,
      b: b.id,
      aPort,
      bPort,
      type,
    };
    ensureInterface(a, aPort, type);
    ensureInterface(b, bPort, type);
    state.links.push(link);
    persist();
    renderAll();
    if (!silent) {
      selectLink(link.id);
      toast(`${a.name} ${aPort} ↔ ${b.name} ${bPort}`);
    }
    return link;
  }

  function linkIsUp(link) {
    const a = deviceById(link.a);
    const b = deviceById(link.b);
    if (!a || !b) return false;
    const ai = a.interfaces?.[link.aPort];
    const bi = b.interfaces?.[link.bPort];
    return Boolean(a.running && b.running && !ai?.shutdown && !bi?.shutdown);
  }

  function renderLinks() {
    const layer = $('#linkLayer');
    if (!layer) return;
    layer.setAttribute('viewBox', '0 0 1300 780');
    let svg = '';
    state.links.forEach((link) => {
      const a = deviceById(link.a);
      const b = deviceById(link.b);
      if (!a || !b) return;
      const up = linkIsUp(link);
      const cls = `lab-link ${link.type === 'serial' ? 'serial' : ''} ${up ? '' : 'down'} ${state.selectedLink === link.id ? 'selected' : ''}`.trim();
      svg += `<line class="lab-link-hit" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" data-link-id="${esc(link.id)}"></line>`;
      svg += `<line class="${cls}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" data-link-id="${esc(link.id)}"></line>`;
      svg += `<circle class="link-end ${up ? '' : 'down'}" cx="${a.x}" cy="${a.y}" r="4"></circle>`;
      svg += `<circle class="link-end ${up ? '' : 'down'}" cx="${b.x}" cy="${b.y}" r="4"></circle>`;
    });
    layer.innerHTML = svg;
    $$('.lab-link, .lab-link-hit', layer).forEach((line) => {
      line.addEventListener('click', (e) => {
        e.stopPropagation();
        selectLink(line.dataset.linkId);
      });
    });
  }

  function renderDevices() {
    const layer = $('#deviceLayer');
    if (!layer) return;
    layer.innerHTML = state.devices.map((d) => {
      const selected = state.selectedDevice === d.id ? 'selected' : '';
      const source = state.pendingLink === d.id ? 'link-source' : '';
      return `
        <button class="lab-device ${selected} ${source}" data-id="${esc(d.id)}" type="button" title="${esc(d.name)}（${TYPE_LABEL[d.type]}）" style="left:${d.x}px;top:${d.y}px">
          <span class="device-icon ${esc(d.type)}"></span>
          <span class="device-name">${esc(d.name)}</span>
          <span class="device-led ${d.running ? 'on' : ''}"></span>
        </button>`;
    }).join('');
    $$('.lab-device', layer).forEach((el) => {
      el.addEventListener('pointerdown', (e) => onDevicePointerDown(e, el.dataset.id));
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.tool !== 'select') onDeviceClick(el.dataset.id);
      });
      el.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        selectDevice(el.dataset.id, true);
      });
    });
  }

  function renderAll() {
    renderDevices();
    renderLinks();
    updateCanvasMeta();
    updateSelectionInfo();
    renderConsole();
  }

  function updateCanvasMeta() {
    const total = state.devices.length;
    const links = state.links.length;
    const summary = $('#canvasSummary');
    if (summary) summary.textContent = `${total} 台设备 · ${links} 条链路`;
    const title = $('#topologyTitle');
    if (title) title.textContent = state.title || '新建拓扑';
    const footer = $('#footerStatus');
    if (footer) footer.textContent = state.selectedDevice
      ? `已选择 ${deviceById(state.selectedDevice)?.name || ''}`
      : state.selectedLink ? '已选择链路' : '就绪';
  }

  function updateSelectionInfo() {
    const info = $('#selectionInfo');
    if (!info) return;
    if (state.selectedDevice) {
      const d = deviceById(state.selectedDevice);
      info.textContent = d ? `${d.name} · ${TYPE_LABEL[d.type]} · ${d.running ? '运行中' : '已停止'}` : '未选择设备';
    } else if (state.selectedLink) {
      const l = linkById(state.selectedLink);
      const a = l && deviceById(l.a);
      const b = l && deviceById(l.b);
      info.textContent = l ? `链路：${a?.name} ${l.aPort} ↔ ${b?.name} ${l.bPort}` : '未选择设备';
    } else {
      info.textContent = '未选择设备';
    }
    const hint = $('#toolHint');
    if (hint) {
      const map = { select: '选择 / 移动', auto: 'Auto 连线', copper: 'Copper 连线', serial: 'Serial 连线' };
      hint.textContent = `当前工具：${map[state.tool] || state.tool}`;
    }
  }

  function selectDevice(id, focusConsole = false) {
    if (state.tool !== 'select') {
      onDeviceClick(id);
      return;
    }
    state.selectedDevice = id;
    state.selectedLink = null;
    state.pendingLink = null;
    renderAll();
    if (focusConsole) $('#consoleInput')?.focus();
  }

  function selectLink(id) {
    state.selectedLink = id;
    state.selectedDevice = null;
    state.pendingLink = null;
    renderAll();
  }

  function clearSelection() {
    state.selectedDevice = null;
    state.selectedLink = null;
    state.pendingLink = null;
    renderAll();
  }

  function onDevicePointerDown(e, id) {
    if (state.tool !== 'select') return;
    e.preventDefault();
    const d = deviceById(id);
    if (!d) return;
    selectDevice(id);
    const canvas = $('#labCanvas');
    const rect = canvas.getBoundingClientRect();
    state.drag = { id, startX: e.clientX, startY: e.clientY, x: d.x, y: d.y, rect, moved: false };
  }

  function onDeviceClick(id) {
    if (state.tool === 'select') return;
    if (!state.pendingLink) {
      state.pendingLink = id;
      renderAll();
      toast(`已选择起点：${deviceById(id)?.name || ''}，请点击另一台设备`);
      return;
    }
    if (state.pendingLink === id) {
      state.pendingLink = null;
      renderAll();
      toast('已取消连线');
      return;
    }
    const a = state.pendingLink;
    state.pendingLink = null;
    addLink(a, id, state.tool === 'auto' ? 'auto' : state.tool);
  }

  function renderConsole() {
    const output = $('#consoleOutput');
    const title = $('#consoleTitle');
    const prompt = $('#consolePrompt');
    const input = $('#consoleInput');
    const led = $('.console-led');
    if (!output) return;
    const d = state.selectedDevice ? deviceById(state.selectedDevice) : null;
    if (!d) {
      title.textContent = 'CLI';
      prompt.textContent = 'NetLab>';
      output.innerHTML = '<div class="console-line muted">点击拓扑中的设备，打开对应设备的 CLI。</div>';
      input.placeholder = '点击设备后输入命令';
      led?.classList.remove('on');
      return;
    }
    title.textContent = `${d.name}（${TYPE_LABEL[d.type]}）`;
    prompt.textContent = getPrompt(d);
    input.placeholder = d.type === 'pc' || d.type === 'server'
      ? '输入 help 或 ipconfig'
      : '输入 help、system-view 或 display 命令';
    led?.classList.toggle('on', d.running);
    output.innerHTML = (d.cli?.output || []).map((line) => `<div class="console-line ${line.cls || ''}">${esc(line.text)}</div>`).join('');
    output.scrollTop = output.scrollHeight;
  }

  function getPrompt(d) {
    if (!d) return 'NetLab>';
    if (d.type === 'pc' || d.type === 'server') return `${d.name}>`;
    if (d.cli.mode === 'system') return `[${d.name}]`;
    if (d.cli.mode === 'interface') return `[${d.name}-${d.cli.iface}]`;
    if (d.cli.mode === 'vlan') return `[${d.name}-vlan${d.cli.vlan}]`;
    return `<${d.name}>`;
  }

  function writeLine(d, text, cls = '') {
    if (!d.cli) d.cli = { mode: 'user', output: [], history: [] };
    if (!d.cli.output) d.cli.output = [];
    d.cli.output.push({ text, cls });
    if (d.cli.output.length > 500) d.cli.output.splice(0, d.cli.output.length - 500);
    if (state.selectedDevice === d.id) {
      renderConsole();
      const output = $('#consoleOutput');
      if (output) output.scrollTop = output.scrollHeight;
    }
  }

  function writeLines(d, lines, cls = '') {
    lines.forEach((line) => writeLine(d, line, cls));
  }

  function normalizeIface(value) {
    let v = String(value || '').trim();
    v = v.replace(/^GigabitEthernet/i, 'GE').replace(/^GigE/i, 'GE');
    if (/^g\d/i.test(v)) v = `GE${v.slice(1)}`;
    v = v.replace(/^Ethernet/i, 'eth').replace(/^Eth/i, 'eth');
    v = v.replace(/^Serial/i, 'Serial');
    return v.toUpperCase().startsWith('GE') ? v.toUpperCase().replace('GE', 'GE') : v;
  }

  function canonicalIface(value) {
    let v = normalizeIface(value);
    if (/^GE/i.test(v)) return `GE${v.slice(2).toUpperCase()}`;
    if (/^SERIAL/i.test(v)) return `Serial${v.slice(6)}`;
    if (/^ETH/i.test(v)) return `eth${v.slice(3)}`;
    return v;
  }

  function deviceIPs(d) {
    const ips = [];
    if (d.type === 'pc' || d.type === 'server') {
      if (d.ip) ips.push(d.ip);
    } else {
      Object.entries(d.interfaces || {}).forEach(([name, iface]) => {
        if (iface.ip) ips.push(iface.ip);
      });
    }
    return ips;
  }

  function findDeviceByIP(ip) {
    return state.devices.find((d) => deviceIPs(d).includes(ip));
  }

  function hasPath(fromId, toId) {
    if (fromId === toId) return true;
    const visited = new Set([fromId]);
    const queue = [fromId];
    while (queue.length) {
      const current = queue.shift();
      state.links.filter((l) => l.a === current || l.b === current).forEach((l) => {
        if (!linkIsUp(l)) return;
        const next = l.a === current ? l.b : l.a;
        if (!state.devices.find((d) => d.id === next)?.running) return;
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      });
    }
    return visited.has(toId);
  }

  function pingOutput(d, args) {
    const target = args[0];
    if (!target || !/^\d{1,3}(\.\d{1,3}){3}$/.test(target)) {
      writeLine(d, '用法：ping <IP地址>', 'error');
      return;
    }
    if (!deviceIPs(d).length) {
      writeLine(d, '请先配置本机 IP 地址。', 'error');
      return;
    }
    const targetDevice = findDeviceByIP(target);
    if (!targetDevice || !d.running) {
      writeLine(d, `Ping ${target}: 请求超时。`, 'error');
      return;
    }
    if (!hasPath(d.id, targetDevice.id)) {
      writeLine(d, `Ping ${target}: 请求超时（拓扑中没有可用路径）。`, 'error');
      return;
    }
    writeLine(d, `Ping ${target} 32 字节数据：`);
    for (let i = 0; i < 4; i++) writeLine(d, `来自 ${target} 的回复: 字节=32 时间=1ms TTL=64`, 'success');
    writeLine(d, `Ping 统计信息: 已发送 = 4，已接收 = 4，丢失 = 0 (0% 丢失)`);
  }

  function configLines(d) {
    const lines = [`sysname ${d.name}`];
    if (d.type === 'pc' || d.type === 'server') {
      lines.push('interface eth0');
      if (d.ip) lines.push(` ip address ${d.ip} ${d.mask || '255.255.255.0'}`);
      if (d.gateway) lines.push(` gateway ${d.gateway}`);
      return lines;
    }
    if (d.type === 'router') {
      Object.entries(d.interfaces || {}).forEach(([name, i]) => {
        lines.push(`interface ${name}`);
        if (i.ip) lines.push(` ip address ${i.ip} ${i.mask || '255.255.255.0'}`);
        if (i.shutdown) lines.push(' shutdown');
      });
      (d.routes || []).forEach((r) => lines.push(`ip route-static ${r.network} ${r.mask} ${r.nextHop}`));
    }
    if (d.type === 'switch') {
      Object.keys(d.vlans || {}).forEach((v) => lines.push(`vlan ${v}`));
      Object.entries(d.interfaces || {}).forEach(([name, i]) => {
        if (i.linkType === 'access' || i.linkType === 'trunk') {
          lines.push(`interface ${name}`);
          lines.push(` port link-type ${i.linkType}`);
          if (i.linkType === 'access') lines.push(` port default vlan ${i.accessVlan || 1}`);
          if (i.linkType === 'trunk') lines.push(` port trunk allow-pass vlan ${(i.trunkVlans || []).join(' ')}`);
        }
      });
    }
    return lines;
  }

  function interfaceBrief(d) {
    const lines = ['Interface                   IP Address/Mask      Physical   Protocol'];
    if (d.type === 'pc' || d.type === 'server') {
      lines.push(`eth0                       ${d.ip || 'unassigned'}/${d.mask || '24'}       up         up`);
      return lines;
    }
    Object.entries(d.interfaces || {}).forEach(([name, i]) => {
      lines.push(`${name.padEnd(26)} ${(i.ip || 'unassigned').padEnd(18)} ${i.shutdown ? 'down' : 'up'}       ${i.ip ? 'up' : 'down'}`);
    });
    if (!Object.keys(d.interfaces || {}).length) lines.push('（暂无接口配置，请使用 interface 命令配置）');
    return lines;
  }

  function routingTable(d) {
    const lines = ['Routing Tables: Public', 'Destinations : 0        Routes : 0', '', 'Destination/Mask    Proto   Pre  Cost      NextHop'];
    const routes = [];
    Object.entries(d.interfaces || {}).forEach(([name, i]) => {
      if (!i.ip) return;
      const net = i.ip.split('.').slice(0, 3).join('.') + '.0/24';
      routes.push(`${net.padEnd(18)} Direct  0    0         ${i.ip}`);
    });
    (d.routes || []).forEach((r) => routes.push(`${(r.network + '/' + r.prefix).padEnd(18)} Static  60   0         ${r.nextHop}`));
    lines.push(...routes.slice(0, 12));
    return lines;
  }

  function vlanLines(d) {
    if (!d.vlans) return ['（非交换机设备）'];
    const lines = ['The total number of vlans is : ' + Object.keys(d.vlans).length];
    lines.push('VID  Type    Ports');
    Object.entries(d.vlans).forEach(([id, v]) => lines.push(`${String(id).padEnd(4)} common  ${(v.ports || []).join(' ') || '—'}`));
    return lines;
  }

  function portVlanLines(d) {
    const lines = ['Port                    Link Type    PVID  Trunk VLAN List'];
    Object.entries(d.interfaces || {}).forEach(([name, i]) => {
      lines.push(`${name.padEnd(24)} ${String(i.linkType || 'access').padEnd(12)} ${String(i.accessVlan || 1).padEnd(6)} ${(i.trunkVlans || []).join(' ')}`);
    });
    if (!Object.keys(d.interfaces || {}).length) lines.push('（暂无端口配置）');
    return lines;
  }

  function helpLines(d) {
    const common = ['help / ?                         查看帮助', 'display current-configuration      查看当前配置', 'display ip interface brief         查看接口概况', 'ping <IP>                          测试连通性', 'save                              保存拓扑', 'clear                             清屏', 'quit                               退出当前视图'];
    if (d.type === 'pc' || d.type === 'server') {
      return ['PC / 服务器命令：', 'ipconfig                           查看 IP 配置', 'ipconfig <IP> <掩码> [网关]       配置 IP', 'ping <IP>                          测试连通性', 'help / ?                          查看帮助', 'clear                             清屏'];
    }
    const extra = d.type === 'router'
      ? ['system-view                       进入系统视图', 'interface <接口>                  进入接口视图', 'ip address <IP> <掩码>             配置接口地址', 'undo shutdown / shutdown           开启/关闭接口', 'ip route-static <网络> <掩码> <下一跳>  配置静态路由', 'display ip routing-table           查看路由表']
      : ['system-view                       进入系统视图', 'vlan <VLAN ID> / vlan batch ...   创建 VLAN', 'interface <接口>                  进入接口视图', 'port link-type access|trunk       设置端口类型', 'port default vlan <VLAN ID>       设置 Access VLAN', 'port trunk allow-pass vlan ...     设置 Trunk VLAN', 'display vlan                       查看 VLAN', 'display port vlan                  查看端口 VLAN'];
    return ['通用命令：', ...common, '', '配置命令：', ...extra];
  }

  function formatIpMask(ip, mask) {
    if (!ip) return;
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) throw new Error('IP 地址格式不正确');
    if (mask && !/^\d{1,3}(\.\d{1,3}){3}$/.test(mask) && !/^\d{1,2}$/.test(mask)) throw new Error('掩码格式不正确');
  }

  function handleCommand(d, raw) {
    const line = raw.trim();
    if (!line) return;
    const parts = line.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const args = parts.slice(1);

    if (cmd === 'clear') {
      d.cli.output = [];
      renderConsole();
      return;
    }
    if (cmd === 'help' || cmd === '?') { writeLines(d, helpLines(d)); return; }
    if (cmd === 'save') { persist(); writeLine(d, '配置已保存。', 'success'); return; }
    if (cmd === 'ping') { pingOutput(d, args); return; }

    if (d.type === 'pc' || d.type === 'server') {
      if (cmd === 'ipconfig') {
        if (!args.length) {
          writeLine(d, 'Windows IP Configuration');
          writeLine(d, `IP Address: ${d.ip || '0.0.0.0'}`);
          writeLine(d, `Subnet Mask: ${d.mask || '0.0.0.0'}`);
          writeLine(d, `Default Gateway: ${d.gateway || '0.0.0.0'}`);
        } else {
          try {
            formatIpMask(args[0], args[1]);
            d.ip = args[0];
            d.mask = args[1] || '255.255.255.0';
            d.gateway = args[2] || '';
            persist();
            writeLine(d, `已配置 IP：${d.ip}/${d.mask}${d.gateway ? ' 网关 ' + d.gateway : ''}`, 'success');
          } catch (err) { writeLine(d, err.message, 'error'); }
        }
        return;
      }
      writeLine(d, `PC/服务器不支持命令：${cmd}。输入 help 查看命令。`, 'error');
      return;
    }

    if (cmd === 'system-view' || cmd === 'sys') {
      if (d.cli.mode === 'user') {
        d.cli.mode = 'system';
        writeLine(d, 'Enter system view, return user view with Ctrl+Z.');
      } else {
        writeLine(d, '已经在系统视图中。', 'muted');
      }
      return;
    }

    if (cmd === 'quit') {
      if (d.cli.mode === 'interface' || d.cli.mode === 'vlan') {
        if (d.cli.mode === 'interface') d.cli.iface = null;
        if (d.cli.mode === 'vlan') d.cli.vlan = null;
        d.cli.mode = 'system';
      } else if (d.cli.mode === 'system') {
        d.cli.mode = 'user';
      }
      return;
    }
    if (cmd === 'return') { d.cli.mode = 'user'; d.cli.iface = null; d.cli.vlan = null; return; }

    if (cmd === 'sysname') {
      if (d.cli.mode !== 'system') { writeLine(d, '请先进入 system-view。', 'error'); return; }
      if (!args[0]) { writeLine(d, '用法：sysname <名称>', 'error'); return; }
      d.name = args[0];
      persist();
      renderAll();
      writeLine(d, `设备名称已改为 ${d.name}`, 'success');
      return;
    }

    if (cmd === 'display' || cmd === 'dis') {
      const what = args.join(' ').toLowerCase();
      if (what.includes('current-configuration') || what.includes('current')) {
        writeLines(d, configLines(d));
      } else if (what.includes('routing-table') || what.includes('route')) {
        writeLines(d, routingTable(d));
      } else if (what.includes('vlan')) {
        writeLines(d, args.join(' ').toLowerCase().includes('port') ? portVlanLines(d) : vlanLines(d));
      } else if (what.includes('interface') || what.includes('ip interface')) {
        writeLines(d, interfaceBrief(d));
      } else if (what.includes('version')) {
        writeLine(d, `NetLab 简化 VRP 1.0（${d.name}）`);
      } else {
        writeLines(d, ['Usage: display current-configuration | ip interface brief | ip routing-table | vlan | port vlan | version']);
      }
      return;
    }

    if (cmd === 'ipconfig') { writeLine(d, '此命令仅在 PC / 服务器设备上可用。', 'error'); return; }

    if (d.type === 'switch' && cmd === 'vlan') {
      if (d.cli.mode !== 'system') { writeLine(d, '请先进入 system-view。', 'error'); return; }
      if (args[0]?.toLowerCase() === 'batch') {
        const ids = args.slice(1).map((x) => Number(x)).filter((x) => x > 0);
        if (!ids.length) { writeLine(d, '用法：vlan batch 10 20', 'error'); return; }
        ids.forEach((id) => { if (!d.vlans[id]) d.vlans[id] = { ports: [] }; });
        persist();
        writeLine(d, `创建 VLAN：${ids.join(' ')}`, 'success');
        return;
      }
      const id = Number(args[0]);
      if (!id || id < 1 || id > 4094) { writeLine(d, '用法：vlan <1-4094>', 'error'); return; }
      if (!d.vlans[id]) d.vlans[id] = { ports: [] };
      d.cli.mode = 'vlan';
      d.cli.vlan = id;
      persist();
      writeLine(d, `进入 VLAN ${id} 视图。`);
      return;
    }

    if (cmd === 'interface' || cmd === 'int') {
      if (d.cli.mode !== 'system') { writeLine(d, '请先进入 system-view。', 'error'); return; }
      if (!args[0]) { writeLine(d, '用法：interface <接口名>，例如 interface GE0/0/1', 'error'); return; }
      const iface = canonicalIface(args[0]);
      ensureInterface(d, iface, /^Serial/i.test(iface) ? 'serial' : 'copper');
      d.cli.mode = 'interface';
      d.cli.iface = iface;
      writeLine(d, `进入接口 ${iface} 视图。`);
      return;
    }

    if (d.cli.mode === 'interface') {
      const iface = d.interfaces?.[d.cli.iface];
      if (!iface) { writeLine(d, `接口 ${d.cli.iface} 不存在。`, 'error'); return; }
      if ((cmd === 'ip' && args[0]?.toLowerCase() === 'address') || (cmd === 'ip' && args[0]?.toLowerCase() === 'add')) {
        if (args.length < 3) { writeLine(d, '用法：ip address <IP> <掩码>', 'error'); return; }
        try {
          formatIpMask(args[1], args[2]);
          iface.ip = args[1];
          iface.mask = args[2];
          persist();
          writeLine(d, `接口 ${d.cli.iface} IP 已设置为 ${iface.ip} ${iface.mask}`, 'success');
        } catch (err) { writeLine(d, err.message, 'error'); }
        return;
      }
      if (cmd === 'shutdown') { iface.shutdown = true; persist(); renderLinks(); writeLine(d, `接口 ${d.cli.iface} 已关闭。`, 'success'); return; }
      if (cmd === 'undo' && args[0]?.toLowerCase().startsWith('sh')) { iface.shutdown = false; persist(); renderLinks(); writeLine(d, `接口 ${d.cli.iface} 已开启。`, 'success'); return; }
      if (d.type === 'switch' && cmd === 'port' && args[0]?.toLowerCase() === 'link-type' && args[1]) {
        const type = args[1].toLowerCase();
        if (!['access', 'trunk'].includes(type)) { writeLine(d, '用法：port link-type access|trunk', 'error'); return; }
        iface.linkType = type;
        persist();
        writeLine(d, `端口 ${d.cli.iface} 已设置为 ${type}。`, 'success');
        return;
      }
      if (d.type === 'switch' && cmd === 'port' && args[0]?.toLowerCase() === 'default' && args[1]?.toLowerCase() === 'vlan' && args[2]) {
        const vid = Number(args[2]);
        if (!d.vlans[vid]) d.vlans[vid] = { ports: [] };
        iface.accessVlan = vid;
        Object.values(d.vlans).forEach((v) => { v.ports = (v.ports || []).filter((p) => p !== d.cli.iface); });
        d.vlans[vid].ports.push(d.cli.iface);
        persist();
        writeLine(d, `端口 ${d.cli.iface} 已划入 VLAN ${vid}。`, 'success');
        return;
      }
      if (d.type === 'switch' && cmd === 'port' && args[0]?.toLowerCase() === 'trunk' && args[1]?.toLowerCase() === 'allow-pass' && args[2]?.toLowerCase() === 'vlan') {
        const vids = args.slice(3).flatMap((x) => x.toLowerCase() === 'all' ? Object.keys(d.vlans).map(Number) : x.split(',').map(Number)).filter((x) => x > 0);
        iface.trunkVlans = vids;
        persist();
        writeLine(d, `Trunk 允许 VLAN：${vids.join(' ') || '无'}`, 'success');
        return;
      }
    }

    if (cmd === 'ip' && args[0]?.toLowerCase() === 'route-static') {
      if (d.type !== 'router') { writeLine(d, '此命令仅路由器支持。', 'error'); return; }
      if (d.cli.mode !== 'system') { writeLine(d, '请先进入 system-view。', 'error'); return; }
      if (args.length < 4) { writeLine(d, '用法：ip route-static <目的网络> <掩码> <下一跳>', 'error'); return; }
      try {
        formatIpMask(args[1], args[2]);
      } catch (err) { writeLine(d, err.message, 'error'); return; }
      d.routes.push({ network: args[1], mask: args[2], prefix: maskToPrefix(args[2]), nextHop: args[3] });
      persist();
      writeLine(d, `已添加静态路由：${args.slice(1).join(' ')}`, 'success');
      return;
    }

    writeLine(d, `未知命令：${cmd}。输入 help 查看可用命令。`, 'error');
  }

  function maskToPrefix(mask) {
    if (!mask) return 24;
    if (mask === '24' || mask === '255.255.255.0') return 24;
    if (mask === '16' || mask === '255.255.0.0') return 16;
    if (mask === '8' || mask === '255.0.0.0') return 8;
    const parts = mask.split('.').map(Number);
    if (parts.length !== 4) return 24;
    return parts.reduce((sum, x) => sum + ((x >>> 0).toString(2).match(/1/g) || []).length, 0);
  }

  function submitConsole(value) {
    const d = state.selectedDevice ? deviceById(state.selectedDevice) : null;
    if (!d) {
      toast('请先点击拓扑中的设备');
      return;
    }
    const text = String(value || '').trim();
    if (!text) return;
    writeLine(d, getPrompt(d) + ' ' + text, 'command');
    if (!d.cli.history) d.cli.history = [];
    if (d.cli.history[d.cli.history.length - 1] !== text) d.cli.history.push(text);
    d.cli.historyIndex = null;
    handleCommand(d, text);
    persist();
  }

  function bindConsole() {
    const form = $('#consoleForm');
    const input = $('#consoleInput');
    if (!form || !input) return;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const value = input.value;
      input.value = '';
      submitConsole(value);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      const d = state.selectedDevice ? deviceById(state.selectedDevice) : null;
      if (!d || !d.cli?.history?.length) return;
      const history = d.cli.history;
      if (e.key === 'ArrowUp') d.cli.historyIndex = Math.min(history.length - 1, (d.cli.historyIndex ?? history.length) - 1);
      else d.cli.historyIndex = Math.min(history.length - 1, (d.cli.historyIndex ?? -1) + 1);
      input.value = history[d.cli.historyIndex] || '';
      e.preventDefault();
    });
    $('#clearConsole')?.addEventListener('click', () => {
      const d = state.selectedDevice ? deviceById(state.selectedDevice) : null;
      if (d) d.cli.output = [];
      else $('#consoleOutput').innerHTML = '';
      renderConsole();
    });
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        devices: state.devices,
        links: state.links,
        nextId: state.nextId,
        nextCounts: state.nextCounts,
        title: state.title,
      }));
    } catch (e) {
      // 浏览器存储不可用时仍可继续使用页面。
    }
  }

  function loadSaved() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (!raw || !Array.isArray(raw.devices)) return false;
      state.devices = raw.devices;
      state.links = raw.links || [];
      state.nextId = raw.nextId || 1;
      state.nextCounts = raw.nextCounts || { router: 0, switch: 0, pc: 0, server: 0 };
      state.title = raw.title || '已保存拓扑';
      state.devices.forEach((d) => {
        if (!d.cli) d.cli = { mode: d.type === 'pc' || d.type === 'server' ? 'pc' : 'user', iface: null, vlan: null, output: [], history: [] };
        if (!d.interfaces) d.interfaces = {};
        if (!d.vlans) d.vlans = d.type === 'switch' ? { '1': { ports: [] } } : {};
      });
      state.selectedDevice = null;
      state.selectedLink = null;
      state.pendingLink = null;
      renderAll();
      return true;
    } catch (e) {
      return false;
    }
  }

  function clearState(title = '新建拓扑') {
    state.devices = [];
    state.links = [];
    state.nextId = 1;
    state.nextCounts = { router: 0, switch: 0, pc: 0, server: 0 };
    state.selectedDevice = null;
    state.selectedLink = null;
    state.pendingLink = null;
    state.title = title;
    persist();
    renderAll();
  }

  function loadSample() {
    state.devices = [];
    state.links = [];
    state.nextId = 1;
    state.nextCounts = { router: 0, switch: 0, pc: 0, server: 0 };
    state.selectedDevice = null;
    state.selectedLink = null;
    state.pendingLink = null;
    state.title = '示例拓扑';
    const add = (type, x, y, name) => {
      const d = initDevice(type, x, y, name);
      state.devices.push(d);
      return d;
    };
    const ar2 = add('router', 280, 100, 'AR2');
    const ar3 = add('router', 650, 100, 'AR3');
    const sw1 = add('switch', 255, 275, 'LSW1');
    const sw2 = add('switch', 650, 275, 'LSW2');
    add('pc', 130, 470, 'PC1');
    add('pc', 370, 470, 'PC2');
    add('pc', 560, 470, 'PC3');
    add('pc', 790, 470, 'PC4');
    state.nextCounts = { router: 2, switch: 2, pc: 4, server: 0 };
    // 使用指定端口建立截图同款拓扑
    const connect = (a, b, aPort, bPort, type = 'copper') => {
      ensureInterface(a, aPort, type);
      ensureInterface(b, bPort, type);
      state.links.push({ id: newId('link'), a: a.id, b: b.id, aPort, bPort, type });
    };
    connect(ar2, ar3, 'Serial0/0/0', 'Serial0/0/0', 'serial');
    connect(ar2, sw1, 'GE0/0/0', 'GE0/0/1');
    connect(sw1, state.devices.find((d) => d.name === 'PC1'), 'GE0/0/2', 'eth0');
    connect(sw1, state.devices.find((d) => d.name === 'PC2'), 'GE0/0/3', 'eth0');
    connect(ar3, sw2, 'GE0/0/0', 'GE0/0/1');
    connect(sw2, state.devices.find((d) => d.name === 'PC3'), 'GE0/0/2', 'eth0');
    connect(sw2, state.devices.find((d) => d.name === 'PC4'), 'GE0/0/3', 'eth0');
    persist();
    renderAll();
    toast('已加载示例拓扑');
  }

  function deleteSelected() {
    if (state.selectedLink) {
      state.links = state.links.filter((l) => l.id !== state.selectedLink);
      state.selectedLink = null;
    } else if (state.selectedDevice) {
      const id = state.selectedDevice;
      state.links = state.links.filter((l) => l.a !== id && l.b !== id);
      state.devices = state.devices.filter((d) => d.id !== id);
      state.selectedDevice = null;
    } else {
      toast('请先选择设备或链路');
      return;
    }
    persist();
    renderAll();
    toast('已删除');
  }

  function setTool(tool) {
    state.tool = tool;
    state.pendingLink = null;
    state.linkType = tool === 'auto' || tool === 'copper' || tool === 'serial' ? tool : state.linkType;
    $$('.link-tool').forEach((btn) => btn.classList.toggle('active', btn.dataset.tool === tool));
    const canvas = $('#labCanvas');
    if (canvas) canvas.classList.toggle('link-mode', tool !== 'select');
    renderAll();
  }

  function toggleRunning(mode) {
    const targets = state.selectedDevice ? [deviceById(state.selectedDevice)].filter(Boolean) : state.devices;
    if (!targets.length) { toast('没有可操作的设备'); return; }
    targets.forEach((d) => { d.running = mode === 'start'; });
    persist();
    renderAll();
    toast(mode === 'start' ? '已启动设备' : '已停止设备');
  }

  function bindPalette() {
    $$('.palette-device').forEach((btn) => {
      btn.addEventListener('click', () => addDevice(btn.dataset.type));
      btn.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/plain', btn.dataset.type);
        e.dataTransfer.effectAllowed = 'copy';
      });
    });
    $$('.link-tool').forEach((btn) => {
      btn.addEventListener('click', () => setTool(btn.dataset.tool));
    });
  }

  function addDevice(type, x, y) {
    const canvas = $('#labCanvas');
    const rect = canvas.getBoundingClientRect();
    const px = x ?? Math.min(1120, 250 + (state.devices.length % 5) * 150);
    const py = y ?? Math.min(600, 220 + Math.floor(state.devices.length / 5) * 130);
    if (px < 40 || py < 40 || px > 1260 || py > 740) return;
    createDevice(type, px, py);
    void rect;
  }

  function bindCanvas() {
    const canvas = $('#labCanvas');
    const wrap = $('#canvasWrap');
    if (!canvas) return;
    canvas.addEventListener('click', (e) => {
      if (e.target === canvas || e.target.id === 'deviceLayer' || e.target.id === 'linkLayer') clearSelection();
    });
    canvas.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    canvas.addEventListener('drop', (e) => {
      e.preventDefault();
      const type = e.dataTransfer.getData('text/plain');
      if (!TYPE_LABEL[type]) return;
      const rect = canvas.getBoundingClientRect();
      addDevice(type, e.clientX - rect.left, e.clientY - rect.top);
    });
    window.addEventListener('pointermove', (e) => {
      if (!state.drag) return;
      const d = deviceById(state.drag.id);
      if (!d) return;
      const dx = e.clientX - state.drag.startX;
      const dy = e.clientY - state.drag.startY;
      if (Math.abs(dx) + Math.abs(dy) > 2) state.drag.moved = true;
      d.x = Math.max(40, Math.min(1260, state.drag.x + dx));
      d.y = Math.max(40, Math.min(740, state.drag.y + dy));
      const el = $(`.lab-device[data-id="${d.id}"]`);
      if (el) { el.style.left = `${d.x}px`; el.style.top = `${d.y}px`; }
      renderLinks();
    });
    window.addEventListener('pointerup', () => {
      if (state.drag) {
        state.drag = null;
        persist();
        updateCanvasMeta();
      }
    });
    void wrap;
  }

  function bindToolbar() {
    $('#newBtn')?.addEventListener('click', () => { clearState('新建拓扑'); toast('已新建空白拓扑'); });
    $('#sampleBtn')?.addEventListener('click', loadSample);
    $('#saveBtn')?.addEventListener('click', () => { persist(); toast('拓扑已保存到本机'); });
    $('#loadBtn')?.addEventListener('click', () => { if (!loadSaved()) toast('本机没有已保存的拓扑'); else toast('已加载本机拓扑'); });
    $('#deleteBtn')?.addEventListener('click', deleteSelected);
    $('#startBtn')?.addEventListener('click', () => toggleRunning('start'));
    $('#stopBtn')?.addEventListener('click', () => toggleRunning('stop'));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Delete' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) deleteSelected();
      if (e.key === 'Escape') { state.pendingLink = null; renderAll(); }
    });
  }

  function boot() {
    bindPalette();
    bindCanvas();
    bindConsole();
    bindToolbar();
    if (!loadSaved()) loadSample();
    renderAll();
  }

  boot();
})();
