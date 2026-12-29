'use strict';
'require view';
'require ui';
'require uci';
'require rpc';

var callStatus = rpc.declare({ object: 'ipv6wl', method: 'status' });
var callRules = rpc.declare({ object: 'ipv6wl', method: 'rules' });
var callNeighbors = rpc.declare({ object: 'ipv6wl', method: 'neighbors' });
var callLogs = rpc.declare({ object: 'ipv6wl', method: 'logs' });
var callToken = rpc.declare({ object: 'ipv6wl', method: 'token' });
var callRegenToken = rpc.declare({ object: 'ipv6wl', method: 'regen_token' });
var callApply = rpc.declare({ object: 'ipv6wl', method: 'apply' });
var callAiPrompt = rpc.declare({ object: 'ipv6wl', method: 'ai_prompt', params: ['base'] });
var callSettingsSave = rpc.declare({ object: 'ipv6wl', method: 'settings_save', params: ['enabled', 'api_enabled', 'log_days'] });

var PROTO_LABEL = { tcp: 'TCP', udp: 'UDP', tcpudp: 'TCP+UDP', icmpv6: 'ICMPv6' };
var PROTO_OPTS = [ [ 'TCP', 'tcp' ], [ 'UDP', 'udp' ], [ 'TCP+UDP', 'tcpudp' ], [ 'ICMPv6', 'icmpv6' ] ];
var MODE_OPTS = [ [ '仅放行', 'allow' ], [ '禁止', 'block' ], [ '全部端口', 'all' ], [ '禁止全部', 'deny' ] ];
var PRESETS = [
	[ 'Web 80,443', '80, 443' ], [ 'SSH 22', '22' ], [ 'RDP 3389', '3389' ], [ 'SMB 445', '445' ],
	[ '群晖 5000,5001', '5000, 5001' ], [ 'RTSP 554', '554' ], [ '端口段 20000/20099', '20000/20099' ]
];

var state = {
	tab: 'rules',
	prefix: '',
	status: {},
	rules: [],
	logs: [],
	token: '',
	showToken: false,
	apiExpand: { list: false, ex: false, log: false }
};

var rootEl = null;

/* ---------------- DOM helper ---------------- */

function E(tag, attrs, kids) {
	var el = document.createElement(tag);
	if (attrs) Object.keys(attrs).forEach(function(k) {
		var v = attrs[k];
		if (v === null || v === undefined || v === false) return;
		if (k === 'class') el.className = v;
		else if (k === 'style') el.setAttribute('style', v);
		else if (k === 'text') el.textContent = v;
		else if (k.indexOf('on') === 0 && typeof v === 'function') el.addEventListener(k.slice(2), v);
		else el.setAttribute(k, v);
	});
	function add(k) {
		if (k === null || k === undefined || k === false) return;
		if (Array.isArray(k)) { k.forEach(add); return; }
		el.appendChild(typeof k === 'object' ? k : document.createTextNode(String(k)));
	}
	add(kids);
	return el;
}

function fmtTime(ts) {
	if (!ts || ts === 0) return '—';
	var d = new Date(Number(ts) * 1000);
	function p(n) { return n < 10 ? '0' + n : '' + n; }
	return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
		p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

function copyText(text) {
	function fallback() {
		var ta = document.createElement('textarea');
		ta.value = text;
		ta.style.position = 'fixed';
		ta.style.opacity = '0';
		document.body.appendChild(ta);
		ta.select();
		try { document.execCommand('copy'); } catch (e) {}
		document.body.removeChild(ta);
		return Promise.resolve();
	}
	if (navigator.clipboard && navigator.clipboard.writeText)
		return navigator.clipboard.writeText(text).catch(fallback);
	return fallback();
}

function apiBase() { return window.location.origin + '/cgi-bin/ipv6wl-api'; }

function commit() {
	return uci.save().then(function() { return uci.apply(); });
}

function entryLabel(e) {
	if (e.mode === 'deny') return { cls: 'block', tag: '禁止全部', text: '' };
	if (e.mode === 'all') return { cls: 'allow', tag: '全部端口', text: '' };
	var p = PROTO_LABEL[e.proto] || e.proto;
	var text = e.proto === 'icmpv6' ? p : (p + ' ' + (e.ports || '').trim());
	return { cls: e.mode === 'block' ? 'block' : 'allow', tag: e.mode === 'block' ? '禁止' : '放行', text: text };
}

function tagEl(cls, text) {
	return E('span', { class: 'ipv6wl-tag ipv6wl-tag-' + cls }, text);
}

function switchEl(checked, onchange) {
	var box = E('input', { type: 'checkbox', style: 'width:16px;height:16px;vertical-align:middle' });
	box.checked = !!checked;
	box.addEventListener('change', function() { onchange(box.checked); });
	return box;
}

/* ---------------- data ---------------- */

function refreshData() {
	return Promise.all([ callStatus(), callRules(), callLogs(), callToken() ]).then(function(r) {
		state.status = r[0] || {};
		state.rules = (r[1] && r[1].rules) || [];
		state.logs = (r[2] && r[2].logs) || [];
		state.token = (r[3] && r[3].token) || '';
		state.prefix = state.status.prefix || '';
		redraw();
	});
}

function redraw() {
	if (!rootEl) return;
	while (rootEl.firstChild) rootEl.removeChild(rootEl.firstChild);
	buildInto(rootEl);
}

/* ---------------- page ---------------- */

function buildInto(root) {
	root.appendChild(buildHeader());
	root.appendChild(buildToolbar());
	root.appendChild(buildTabs());
	root.appendChild(state.tab === 'api' ? buildApiTab() : buildRulesTab());
}

function buildHeader() {
	var st = state.status;
	var fwOk = st.firewall === 'running';
	return E('div', { class: 'cbi-map', style: 'margin-bottom:12px' }, [
		E('h2', { text: 'IPv6 白名单' }),
		E('div', { style: 'display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:12px 0' }, [
			E('div', { style: 'border:1px solid #e5e5e5;border-radius:6px;padding:10px 12px' }, [
				E('div', { style: 'font-size:12px;color:#888', text: '防火墙' }),
				E('div', { style: 'margin-top:4px;font-weight:600;color:' + (fwOk ? '#1D9E75' : '#c33') },
					(fwOk ? '● 运行中' : '● 已停用'))
			]),
			E('div', { style: 'border:1px solid #e5e5e5;border-radius:6px;padding:10px 12px' }, [
				E('div', { style: 'font-size:12px;color:#888', text: '当前前缀' }),
				E('div', { style: 'margin-top:4px;font-family:monospace;font-size:12px', text: st.prefix ? st.prefix + '::/64' : '未获取到 IPv6 前缀' })
			]),
			E('div', { style: 'border:1px solid #e5e5e5;border-radius:6px;padding:10px 12px' }, [
				E('div', { style: 'font-size:12px;color:#888', text: '最后更新' }),
				E('div', { style: 'margin-top:4px;font-size:13px', text: fmtTime(st.updated) })
			])
		])
	]);
}

function buildToolbar() {
	return E('div', { style: 'display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:8px 0 14px' }, [
		switchEl(state.status.enabled, function(v) {
			callSettingsSave(v ? '1' : '0', '', '').then(function(s) {
				state.status = s || state.status;
				return refreshData();
			});
		}),
		E('span', { text: '启用 IPv6 白名单' }),
		E('div', { style: 'margin-left:auto;display:flex;gap:8px' }, [
			E('button', { class: 'btn cbi-button cbi-button-apply', onclick: function() { openRuleModal(null); } }, '＋ 添加规则'),
			E('button', { class: 'btn cbi-button', onclick: function() {
				return callApply().then(function() {
					ui.addNotification(null, E('p', null, '已刷新前缀并应用规则'), 'info');
					return refreshData();
				});
			} }, '刷新前缀'),
			E('button', { class: 'btn cbi-button', onclick: function() {
				return callApply().then(function() {
					ui.addNotification(null, E('p', null, '规则已重新应用'), 'info');
					return refreshData();
				});
			} }, '重新应用规则')
		])
	]);
}

function buildTabs() {
	function tab(id, label) {
		var active = state.tab === id;
		return E('span', {
			style: 'padding:10px 2px;cursor:pointer;font-size:13px;' +
				(active ? 'font-weight:600;border-bottom:2px solid #2f8fdb;' : 'color:#888;border-bottom:2px solid transparent;'),
			onclick: function() {
				state.tab = id;
				if (id === 'api') refreshData(); else redraw();
			}
		}, label);
	}
	return E('div', { style: 'display:flex;gap:22px;border-bottom:1px solid #e5e5e5;margin-bottom:14px' }, [
		tab('rules', '规则白名单'),
		tab('api', '接口管理')
	]);
}

/* ---------------- rules tab ---------------- */

function buildRulesTab() {
	var rows = state.rules.map(function(r) {
		var policy = E('div', { style: 'font-size:12px;line-height:1.7' });
		if (!r.entries || !r.entries.length) policy.appendChild(E('span', { style: 'color:#888', text: '不放行任何端口' }));
		(r.entries || []).forEach(function(e) {
			var l = entryLabel(e);
			policy.appendChild(E('div', null, [ tagEl(l.cls, l.tag), l.text ]));
		});
		return E('tr', { class: 'tr' }, [
			E('td', { class: 'td', style: 'font-weight:500', text: r.name || r.id }),
			E('td', { class: 'td', style: 'font-family:monospace;font-size:12px', text: r.address || (state.prefix ? state.prefix + '::' + r.suffix : '—') }),
			E('td', { class: 'td' }, policy),
			E('td', { class: 'td' }, [
				switchEl(r.enabled, function(v) {
					uci.set('ipv6wl', r.id, 'enabled', v ? '1' : '0');
					commit().then(function() { return callApply(); }).then(refreshData);
				})
			]),
			E('td', { class: 'td', style: 'white-space:nowrap' }, [
				E('button', { class: 'btn cbi-button', style: 'padding:2px 8px', onclick: function() { openRuleModal(r); } }, '编辑'),
				' ',
				E('button', { class: 'btn cbi-button cbi-button-remove', style: 'padding:2px 8px', onclick: function() {
					if (!window.confirm('删除规则 ' + (r.name || r.id) + ' ？')) return;
					uci.remove('ipv6wl', r.id);
					commit().then(function() { return callApply(); }).then(refreshData);
				} }, '删除')
			])
		]);
	});

	if (!rows.length)
		rows.push(E('tr', null, [ E('td', { colspan: 5, style: 'color:#888;padding:12px', text: '还没有规则，点右上角「＋ 添加规则」' }) ]));

	return E('div', null, [
		E('table', { class: 'table cbi-section-table', style: 'width:100%' }, [
			E('tr', { class: 'tr table-titles' }, [
				E('th', { class: 'th', text: '名称' }),
				E('th', { class: 'th', text: '设备地址' }),
				E('th', { class: 'th', text: '端口策略' }),
				E('th', { class: 'th', text: '启用' }),
				E('th', { class: 'th', text: '操作' })
			])
		].concat(rows))
	]);
}

/* ---------------- add / edit modal ---------------- */

function slugify(name) {
	var s = (name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
	return s || 'rule';
}

function validSuffix(s) {
	return /^[0-9a-fA-F]{1,4}(:[0-9a-fA-F]{1,4}){0,3}$/.test(s);
}

function normPorts(str) {
	var out = [];
	var toks = (str || '').replace(/,/g, ' ').split(/\s+/).filter(Boolean);
	for (var i = 0; i < toks.length; i++) {
		var t = toks[i].replace('/', '-');
		var m = t.match(/^(\d+)-(\d+)$/);
		if (m) {
			var a = +m[1], b = +m[2];
			if (a < 1 || b > 65535 || a > b) return null;
			out.push(a + '-' + b);
		} else if (/^\d+$/.test(t)) {
			var n = +t;
			if (n < 1 || n > 65535) return null;
			out.push('' + n);
		} else return null;
	}
	return out.length ? out.join(',') : null;
}

function openRuleModal(rule) {
	callNeighbors().then(function(nb) {
		var neighbors = (nb && nb.neighbors) || [];
		var entries = rule && rule.entries && rule.entries.length
			? rule.entries.map(function(e) { return { mode: e.mode, proto: e.proto || 'tcp', ports: e.ports || '' }; })
			: [ { mode: 'allow', proto: 'tcp', ports: '' } ];
		showRuleModal(rule, neighbors, entries);
	});
}

function showRuleModal(rule, neighbors, entries) {
	var elName = E('input', { class: 'cbi-input-text', type: 'text', value: rule ? rule.name : '', placeholder: '例如 NAS' });
	var elSuffix = E('input', { class: 'cbi-input-text', type: 'text', value: rule ? rule.suffix : '', placeholder: '如 6666' });
	var elSrc = E('input', { class: 'cbi-input-text', type: 'text', value: rule ? rule.src : '', placeholder: '留空 = 任何外网地址，或 2409:8a00:1234::/48' });
	var elAddr = E('div', { style: 'font-family:monospace;font-size:12px;margin-top:4px' });
	var elPrev = E('div', { style: 'font-size:12px;margin-top:10px;padding:8px 10px;border-radius:4px;background:rgba(47,143,219,0.08)' });
	var elEntries = E('div', { style: 'margin-top:8px' });
	var entryRows = [];
	var lastPortsInput = null;

	function refreshAddr() {
		var s = elSuffix.value.trim().replace(/^:+/, '').toLowerCase();
		elAddr.textContent = state.prefix ? (state.prefix + '::' + (s || '<后缀>')) : (s ? '::' + s : '（未获取到前缀，先填后缀）');
	}

	function collectEntries() {
		var list = [];
		entryRows.forEach(function(row) {
			var m = row.mode.value, p = row.proto.value;
			var t = p === 'icmpv6' ? '' : (row.ports.value || '').trim();
			list.push({ mode: m, proto: p, ports: t });
		});
		return list;
	}

	function refreshPreview() {
		refreshAddr();
		var list = collectEntries(), parts = [], hasDeny = false;
		var allows = [], blocks = [];
		list.forEach(function(e) {
			if (e.mode === 'deny') { hasDeny = true; return; }
			if (e.mode === 'all') { parts.push('全部端口放行'); return; }
			if (e.proto === 'icmpv6') {
				(e.mode === 'block' ? blocks : allows).push('ICMPv6（全部）');
				return;
			}
			var t = e.ports ? (PROTO_LABEL[e.proto] + ' ' + (normPorts(e.ports) || e.ports)) : '';
			if (!t) return;
			(e.mode === 'block' ? blocks : allows).push(t);
		});
		var txt = [];
		if (hasDeny) txt.push('禁止全部端口（该设备外网全部拒绝）');
		else {
			if (!parts.length) txt.push(allows.length ? '放行 ' + allows.join('、') : '不放行任何端口');
			if (blocks.length) txt.push('禁止 ' + blocks.join('、'));
		}
		elPrev.textContent = '规则预览：外网 → ' + (elAddr.textContent) + '：' + txt.join('；');
	}

	function syncRow(row) {
		var m = row.mode.value, p = row.proto.value;
		Array.prototype.forEach.call(row.mode.options, function(o) {
			o.disabled = (p === 'icmpv6' && (o.value === 'all' || o.value === 'deny'));
		});
		if (p === 'icmpv6' && (m === 'all' || m === 'deny')) { row.mode.value = 'allow'; m = 'allow'; }
		var modeLocksProto = (m === 'all' || m === 'deny');
		row.proto.disabled = modeLocksProto;
		row.proto.style.opacity = modeLocksProto ? '0.4' : '1';
		var off = modeLocksProto || p === 'icmpv6';
		row.ports.disabled = off;
		row.ports.style.opacity = off ? '0.45' : '1';
		row.ports.placeholder = (m === 'all') ? '全部端口，无需填写'
			: (m === 'deny') ? '禁止全部，无需填写'
			: (p === 'icmpv6') ? '全部 ICMPv6（不可定义端口）'
			: '如 53, 80, 443 或 80/90';
		if (off) row.ports.value = '';
		refreshPreview();
	}

	function addEntryRow(init) {
		init = init || { mode: 'allow', proto: 'tcp', ports: '' };
		var selMode = E('select', { class: 'cbi-input-select' }, MODE_OPTS.map(function(o) {
			return E('option', { value: o[1], selected: o[1] === init.mode ? 'selected' : null }, o[0]);
		}));
		var selProto = E('select', { class: 'cbi-input-select' }, PROTO_OPTS.map(function(o) {
			return E('option', { value: o[1], selected: o[1] === init.proto ? 'selected' : null }, o[0]);
		}));
		selMode.value = init.mode || 'allow';
		selProto.value = init.proto || 'tcp';
		var inpPorts = E('input', { class: 'cbi-input-text', type: 'text', value: init.ports || '', placeholder: '如 53, 80, 443 或 80/90', style: 'flex:1' });
		inpPorts.addEventListener('focus', function() { lastPortsInput = inpPorts; });
		var btnDel = E('button', { class: 'btn cbi-button', type: 'button' }, '移除');
		var row = { mode: selMode, proto: selProto, ports: inpPorts, el: null };

		btnDel.addEventListener('click', function() {
			elEntries.removeChild(row.el);
			entryRows.splice(entryRows.indexOf(row), 1);
			refreshPreview();
		});
		selMode.addEventListener('change', function() { syncRow(row); });
		selProto.addEventListener('change', function() { syncRow(row); });
		inpPorts.addEventListener('input', refreshPreview);

		row.el = E('div', { style: 'display:flex;gap:8px;align-items:center;margin-bottom:8px' }, [ selMode, selProto, inpPorts, btnDel ]);
		entryRows.push(row);
		elEntries.appendChild(row.el);
		syncRow(row);
	}

	entries.forEach(addEntryRow);

	var btnAddEntry = E('button', { class: 'btn cbi-button', type: 'button', onclick: function() { addEntryRow({ mode: 'allow', proto: 'tcp', ports: '' }); } }, '＋ 添加端口项');

	var elPresets = E('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:8px' }, [
		E('span', { style: 'font-size:12px;color:#888', text: '快速填入' })
	].concat(PRESETS.map(function(p) {
		return E('button', {
			class: 'btn cbi-button', type: 'button', style: 'padding:2px 8px;font-size:12px',
			onclick: function() {
				var target = (lastPortsInput && !lastPortsInput.disabled) ? lastPortsInput : null;
				if (!target) { entryRows.forEach(function(r) { if (!target && !r.ports.disabled) target = r.ports; }); }
				if (!target) return;
				var v = target.value.trim();
				target.value = v ? v + ', ' + p[1] : p[1];
				target.focus();
				refreshPreview();
			}
		}, p[0]);
	})));

	neighbors.sort(function(a, b) {
		if (!!a.online !== !!b.online) return a.online ? -1 : 1;
		return (a.ipv4 ? 0 : 1) - (b.ipv4 ? 0 : 1);
	});

	function devLabel(n) {
		var nm = n.comment || n.name || n.mac || n.ip;
		var v4 = n.ipv4 ? ' (' + n.ipv4 + ')' : '';
		return nm + v4 + (n.suffix ? ' — ::' + n.suffix : ' — 无 IPv6');
	}

	var selDev = E('select', { class: 'cbi-input-select', style: 'flex:1' });

	function fillDevices(q) {
		q = (q || '').trim().toLowerCase();
		while (selDev.firstChild) selDev.removeChild(selDev.firstChild);
		selDev.appendChild(E('option', { value: '' }, '— 手动填写后缀 —'));
		neighbors.forEach(function(n) {
			if (q) {
				var full = (state.prefix && n.suffix) ? (state.prefix + '::' + n.suffix) : '';
				var hay = [ n.comment, n.name, n.mac, n.ipv4, n.suffix, full, n.ip ].join(' ').toLowerCase();
				if (hay.indexOf(q) < 0) return;
			}
			selDev.appendChild(E('option', { value: n.suffix || '' }, devLabel(n)));
		});
		if (selDev.options.length === 1)
			selDev.appendChild(E('option', { value: '' }, '（没有匹配的设备）'));
	}
	fillDevices('');

	selDev.addEventListener('change', function() {
		var opt = selDev.options[selDev.selectedIndex];
		if (!opt) return;
		if (selDev.value) elSuffix.value = selDev.value;
		var nm = (opt.textContent || '').split(' — ')[0].replace(/\s*\([0-9.]+\)$/, '');
		if (nm && nm.indexOf('手动填写') < 0 && !elName.value.trim()) elName.value = nm;
		refreshPreview();
	});
	elSuffix.addEventListener('input', refreshPreview);

	var elSearch = E('input', {
		class: 'cbi-input-text', type: 'text', style: 'flex:1',
		placeholder: '输入名称 / IPv4 / IPv6（后缀或完整地址）搜索'
	});
	elSearch.addEventListener('input', function() {
		var v = elSearch.value.trim();
		fillDevices(v);
		if (v.indexOf(':') >= 0) {
			var s = v.toLowerCase().replace(/^:+/, '');
			var p = (state.prefix || '').toLowerCase();
			if (p && s.indexOf(p + ':') === 0) s = s.slice(p.length + 1).replace(/^:+/, '');
			if (/^[0-9a-f]{1,4}(:[0-9a-f]{1,4}){0,3}$/.test(s)) { elSuffix.value = s; refreshPreview(); }
		}
	});

	refreshPreview();

	var content = E('div', { style: 'min-width:520px;max-width:760px' }, [
		E('div', { style: 'display:flex;align-items:center;gap:8px;margin-bottom:6px' }, [
			E('span', { style: 'font-size:12px;color:#888;flex:none', text: '搜索设备' }), elSearch
		]),
		E('div', { style: 'display:flex;align-items:center;gap:8px;margin-bottom:10px' }, [
			E('span', { style: 'font-size:12px;color:#888;flex:none', text: '在线设备' }), selDev
		]),
		E('div', { style: 'display:flex;gap:12px;margin-bottom:10px' }, [
			E('div', { style: 'flex:1' }, [ E('div', { style: 'font-size:12px;color:#888;margin-bottom:4px', text: '名称' }), elName ]),
			E('div', { style: 'flex:1' }, [ E('div', { style: 'font-size:12px;color:#888;margin-bottom:4px', text: '设备 IPv6 后缀' }), elSuffix ])
		]),
		E('div', { style: 'padding:8px 10px;border:1px solid #e5e5e5;border-radius:4px;margin-bottom:12px' }, [
			E('div', { style: 'font-size:12px;color:#888', text: '地址预览' }), elAddr
		]),
		E('div', { style: 'font-size:12px;color:#888;margin-bottom:6px', text: '端口策略（可加多行；优先级 禁止全部 > 禁止 > 全部端口 > 仅放行）' }),
		elEntries,
		E('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap' }, [ btnAddEntry ]),
		elPresets,
		E('div', { style: 'margin-top:12px' }, [
			E('div', { style: 'font-size:12px;color:#888;margin-bottom:4px', text: '来源限制（可选，留空 = 任何外网地址）' }),
			elSrc
		]),
		elPrev
	]);

	function doSave() {
		var name = elName.value.trim();
		var suffix = elSuffix.value.trim().replace(/^:+/, '').toLowerCase();
		var src = elSrc.value.trim();
		if (!validSuffix(suffix)) { ui.addNotification(null, E('p', null, '后缀格式不对：1~4 组 hex，例如 6666 或 a1b2:c3ff:fed4:e5f6'), 'error'); return; }
		if (src && !/^[0-9a-fA-F:]+(\/\d{1,3})?$/.test(src)) { ui.addNotification(null, E('p', null, '来源地址格式不对'), 'error'); return; }

		var list = collectEntries();
		var out = [];
		for (var i = 0; i < list.length; i++) {
			var e = list[i];
			if (e.mode === 'deny' || e.mode === 'all') { out.push(e.mode + '||'); continue; }
			if (e.proto === 'icmpv6') { out.push(e.mode + '|icmpv6|'); continue; }
			var np = normPorts(e.ports);
			if (!np) { ui.addNotification(null, E('p', null, '端口格式不对：' + (e.ports || '(空)') + '，可写 443,8443 或 80/90'), 'error'); return; }
			out.push(e.mode + '|' + e.proto + '|' + np);
		}

		var sid;
		if (rule) {
			sid = rule.id;
		} else {
			sid = slugify(name || suffix);
			if (uci.get('ipv6wl', sid)) sid = sid + '_' + Math.floor(Date.now() / 1000) % 100000;
			uci.add('ipv6wl', 'rule', sid);   // new API: add(conf, type, name)
		}

		uci.set('ipv6wl', sid, 'name', name || sid);
		uci.set('ipv6wl', sid, 'suffix', suffix);
		uci.set('ipv6wl', sid, 'src', src);
		uci.set('ipv6wl', sid, 'enabled', rule ? (rule.enabled ? '1' : '0') : '1');
		uci.unset('ipv6wl', sid, 'entry');
		if (out.length) uci.set('ipv6wl', sid, 'entry', out);

		commit().then(function() {
			return callApply();
		}).then(function() {
			ui.hideModal();
			ui.addNotification(null, E('p', null, '规则已保存并应用'), 'info');
			return refreshData();
		}).catch(function(err) {
			ui.addNotification(null, E('p', null, '保存失败：' + err), 'error');
		});
	}

	ui.showModal(rule ? '编辑规则' : '添加规则', [
		content,
		E('div', { style: 'display:flex;justify-content:flex-end;gap:8px;margin-top:14px' }, [
			E('button', { class: 'btn cbi-button', onclick: function() { ui.hideModal(); } }, '取消'),
			E('button', { class: 'btn cbi-button cbi-button-apply', onclick: doSave }, '保存并应用')
		])
	]);
}

/* ---------------- api tab ---------------- */

function foldSection(key, title, badge, body) {
	var open = state.apiExpand[key];
	var bodyEl = E('div', { style: open ? 'display:block' : 'display:none' }, body);
	return E('div', null, [
		E('div', {
			style: 'display:flex;align-items:center;gap:8px;padding:10px 12px;border-top:1px solid #e5e5e5;cursor:pointer',
			onclick: function() {
				state.apiExpand[key] = !state.apiExpand[key];
				bodyEl.style.display = state.apiExpand[key] ? 'block' : 'none';
			}
		}, [
			E('span', { style: 'font-weight:500', text: title }),
			badge ? E('span', { class: 'badge', text: String(badge) }) : null,
			E('span', { style: 'margin-left:auto;color:#888', text: state.apiExpand[key] ? '收起 ▾' : '展开 ▸' })
		]),
		bodyEl
	]);
}

function buildApiTab() {
	var st = state.status;
	var apiOn = st.api_enabled !== false;
	var last = state.logs && state.logs[0];

	var elToken = E('span', { style: 'font-family:monospace;font-size:12px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' },
		state.showToken ? state.token : 'ipv6wl_••••••••••••••••••••••••');

	var field = function(label, node) {
		return E('div', { style: 'display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid #e5e5e5;border-radius:4px;margin-bottom:8px' }, [
			E('span', { style: 'font-size:12px;color:#888;flex:none;width:62px', text: label }), node
		]);
	};

	var btn = function(text, onclick, style) {
		return E('button', { class: 'btn cbi-button', style: style || 'padding:2px 8px', onclick: onclick }, text);
	};

	function copyBtn(text, label) {
		var b = btn(label || '复制', function() {
			copyText(typeof text === 'function' ? text() : text).then(function() {
				var o = b.textContent; b.textContent = '已复制';
				setTimeout(function() { b.textContent = o; }, 1200);
			});
		});
		return b;
	}

	var apiRows = [
		['GET', '/status', '防火墙状态、总开关、当前前缀、更新时间'],
		['GET', '/rules', '规则列表（含完整地址、端口项）'],
		['POST', '/rules/save', '新建 / 修改一条规则'],
		['POST', '/rules/delete', '删除一条规则'],
		['POST', '/apply', '重建防火墙规则并 reload'],
		['POST', '/refresh', '重读前缀并更新'],
		['GET', '/neighbors', '在线设备（IPv6 / MAC / 主机名 / 后缀）'],
		['GET', '/settings', '读全局设置'],
		['POST', '/settings', '改全局设置（总开关）'],
		['POST', '/token/regenerate', '重新生成令牌（旧令牌立即失效）']
	].map(function(r) {
		var color = r[0] === 'GET' ? '#085041' : '#185FA5';
		var bg = r[0] === 'GET' ? 'rgba(29,158,117,0.16)' : 'rgba(24,95,165,0.14)';
		return E('div', { style: 'display:grid;grid-template-columns:52px 150px minmax(0,1fr);gap:10px;padding:7px 12px;border-top:1px solid #f0f0f0;font-size:13px;align-items:center' }, [
			E('span', { style: 'font-size:11px;font-weight:600;padding:1px 7px;border-radius:999px;text-align:center;color:' + color + ';background:' + bg, text: r[0] }),
			E('span', { style: 'font-family:monospace;font-size:12px', text: r[1] }),
			E('span', { text: r[2] })
		]);
	});

	var curlEx = 'curl -H "Authorization: Bearer $TOKEN" \\\n  ' + apiBase() + '/status\n\n' +
		'curl -H "Authorization: Bearer $TOKEN" -X POST ' + apiBase() + '/rules/save \\\n' +
		'  --data-urlencode "name=NAS" --data-urlencode "suffix=6666" \\\n' +
		'  --data-urlencode "entries=allow|tcp|443,8443;block|tcp|23,515"';

	var logRows = (state.logs || []).map(function(l) {
		return E('div', { style: 'font-family:monospace;font-size:12px;color:#666;line-height:1.9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis' },
			(l.time || '').slice(11) + '  ' + l.method + ' ' + l.path + '  ' + l.code + '  ' + l.ip + (l.note ? '  ' + l.note : ''));
	});
	if (!logRows.length) logRows.push(E('div', { style: 'font-size:12px;color:#888', text: '暂无调用记录' }));

	var selDays = E('select', { class: 'cbi-input-select', style: 'width:96px' }, [1, 3, 7, 30].map(function(d) {
		return E('option', { value: String(d), selected: String(st.log_days || 7) === String(d) ? 'selected' : null }, d + ' 天');
	}));
	selDays.addEventListener('change', function() {
		callSettingsSave('', '', selDays.value).then(refreshData);
	});

	return E('div', null, [
		E('div', { style: 'display:flex;align-items:center;gap:12px;margin-bottom:12px' }, [
			switchEl(apiOn, function(v) {
				callSettingsSave('', v ? '1' : '0', '').then(function(s) { state.status = s || state.status; return refreshData(); });
			}),
			E('span', { text: '启用 HTTP 接口' }),
			E('span', { style: 'margin-left:auto;display:flex;align-items:center;gap:10px' }, [
				E('span', { style: 'font-size:12px;color:#888', text: '● 仅局域网可访问' }),
				E('button', { class: 'btn cbi-button cbi-button-apply', onclick: openAiModal }, 'AI 接入')
			])
		]),
		field('接口地址', [
			E('span', { style: 'font-family:monospace;font-size:12px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', text: apiBase() }),
			copyBtn(apiBase())
		]),
		field('访问令牌', [
			elToken,
			btn(state.showToken ? '隐藏' : '显示', function() { state.showToken = !state.showToken; redraw(); }),
			copyBtn(function() { return state.token; }),
			btn('重新生成', function() {
				if (!window.confirm('重新生成后旧令牌立即失效，确定？')) return;
				callRegenToken().then(function(r) { state.token = (r && r.token) || ''; ui.addNotification(null, E('p', null, '令牌已重新生成'), 'info'); redraw(); });
			})
		]),
		E('div', { style: 'display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid #e5e5e5;border-radius:4px;background:#fafafa;margin-bottom:14px' }, [
			E('span', { style: 'font-size:12px;color:#888;flex:none', text: '最近对接' }),
			E('span', { style: 'font-family:monospace;font-size:12px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#555' },
				last ? ((last.time || '').slice(11) + '  ' + last.method + ' ' + last.path + '  ' + last.code + '  ' + last.ip + (last.note ? '  ·  ' + last.note : '')) : '暂无')
		]),
		E('div', { style: 'border:1px solid #e5e5e5;border-radius:4px' }, [
			foldSection('list', '接口列表', 10, apiRows),
			foldSection('ex', '示例', null, E('pre', { style: 'margin:0;padding:10px 12px;font-family:monospace;font-size:12px;background:#fafafa;white-space:pre-wrap;word-break:break-all;border-top:1px solid #f0f0f0' }, curlEx)),
			foldSection('log', '请求日志', (state.logs || []).length, [
				E('div', { style: 'display:flex;align-items:center;gap:10px;padding:8px 12px;border-top:1px solid #f0f0f0;background:#fafafa' }, [
					E('span', { style: 'font-size:12px;color:#888', text: '日志保留' }),
					selDays,
					E('span', { style: 'font-size:12px;color:#888', text: '到期自动清理（每天 04:00）' })
				]),
				E('div', { style: 'padding:8px 12px 12px;border-top:1px solid #f0f0f0' }, logRows)
			])
		])
	]);
}

var AI_TEMPLATE = [
	'本文件是「IPv6 白名单」插件的接入对接说明，面向 AI 或开发者：任何程序都可以作为调用方接入本插件的 HTTP JSON 接口。',
	'不限操作系统、语言或形态：Shell/Python/Go 脚本、桌面或移动 App、其他路由插件、监控告警系统、AI Agent 都能接入，你只需要写调用方。',
	'',
	'## 接口信息',
	'- Base URL: {{BASE}}',
	'- 认证: 每个请求带请求头  Authorization: Bearer {{TOKEN}}',
	'- 请求体: application/x-www-form-urlencoded（中文/空格请 URL 编码）；GET 也可以用 query 参数',
	'- 响应: {"ok":true,"data":...}  或  {"ok":false,"error":"...","code":401}',
	'- 仅局域网可达；当前前缀 {{PREFIX}}',
	'',
	'## 数据模型',
	'rule:',
	'  id       string  唯一标识（新建时留空，服务端按 name 生成）',
	'  name     string  显示名称',
	'  suffix   string  设备 IPv6 后缀（1~4 组 hex），如 "6666" 或 "a1b2:c3ff:fed4:e5f6"',
	'  src      string  来源限制，空=任意；或 "2409:8a00:1234::/48"',
	'  enabled  1 | 0',
	'  entries  多行端口项，每行一条，"mode|proto|ports"',
	'      mode  allow=仅放行 | block=禁止 | all=全部端口 | deny=禁止全部',
	'            同一设备内优先级: deny > block > all > allow',
	'      proto tcp | udp | tcpudp | icmpv6',
	'            icmpv6 = 全部 ICMPv6（ping 等），不可定义端口，ports 留空',
	'            all / deny 忽略 proto，ports 留空',
	'      ports 如 "443,8443" 或 "23 515" 或 "80/90"（区间，也接受 8000-8010）',
	'  address  string  只读，服务端返回的当前完整 IPv6（前缀 + 后缀）',
	'',
	'## 端点',
	'GET  /status              → {"firewall":"running|stopped","enabled":true,"prefix":"240e:...","updated":1766557123,"api_enabled":true,"log_days":7}',
	'GET  /rules               → {"rules":[{"id":"nas","name":"NAS","suffix":"6666","src":"","enabled":true,"address":"240e:...::6666","entries":[{"mode":"allow","proto":"tcp","ports":"443 8443"}]}]}',
	'POST /rules/save          form: id（空=新建）, name, suffix, src, enabled, entries',
	'                          entries 示例: allow|tcp|443,8443;block|tcp|23,515',
	'                          或重复参数 entry=allow|tcp|443,8443&entry=block|tcp|23,515',
	'                          → {"id":"nas"}   校验失败 → 400 {"ok":false,"error":"invalid suffix"}',
	'POST /rules/delete        form: id',
	'POST /apply               按当前配置重建防火墙并 reload',
	'POST /refresh             重新读前缀并更新',
	'GET  /neighbors           → {"neighbors":[{"name":"nas","comment":"NAS","mac":"aa:bb:cc:dd:ee:ff","ip":"240e:...::6666","ipv4":"192.168.1.10","suffix":"13e","online":true}]}',
	'GET  /settings            → {"enabled":true,"api_enabled":true,"log_days":7}',
	'POST /settings            form: enabled / api_enabled / log_days（1|3|7|30）',
	'POST /token/regenerate    → {"token":"ipv6wl_..."}（旧 token 立即失效）',
	'',
	'## 拿地址的正确方式（重要）',
	'- 不要自己从网卡/系统里取 IPv6：同一设备常有多个地址（DHCPv6 地址 + SLAAC/隐私地址，隐私地址会轮换）。',
	'- 要访问某台设备：先 GET /rules 找到它的规则，直接用规则里的 address 字段（= 防火墙放行的地址），原样复制去访问。',
	'- 添加规则时：在线设备下拉用 GET /neighbors，每条带 name / comment（中文备注）/ ipv4 / suffix，用 suffix 填规则。',
	'- 设备后缀短的是 DHCPv6 地址（如 ::13e、::887），稳定；4 组长后缀的多是会变的隐私地址，尽量别用。',
	'',
	'## 调用示例',
	'curl -H "Authorization: Bearer {{TOKEN}}" "{{BASE}}/status"',
	'curl -H "Authorization: Bearer {{TOKEN}}" -X POST "{{BASE}}/rules/save" \\',
	'  --data-urlencode "name=NAS" --data-urlencode "suffix=6666" \\',
	'  --data-urlencode "entries=allow|tcp|443,8443;block|tcp|23,515"',
	'',
	'## 调用端界面要求（示例，可按需裁剪）',
	'1. 顶部状态条：防火墙状态、当前前缀、最后更新时间（GET /status）',
	'2. 规则列表（GET /rules）：名称 | 完整地址 | 端口策略摘要 | 状态；行内可编辑 / 删除 / 启停',
	'3. 「＋ 添加规则」弹窗：',
	'   - 名称；在线设备下拉（GET /neighbors，选中自动填 suffix 和 name）；',
	'   - suffix 输入框 + 地址预览（prefix 来自 /status）；',
	'   - 端口策略可多行：模式下拉（仅放行/禁止/全部端口/禁止全部）、',
	'     协议下拉（TCP/UDP/TCP+UDP/ICMPv6，选 ICMPv6 时端口锁定为「全部 ICMPv6」不可填，',
	'     且模式只留仅放行/禁止）、端口输入（提示：如 53, 80, 443 或 80/90）、',
	'     快速填入预设（Web 80,443 · SSH 22 · RDP 3389 · SMB 445 · 群晖 5000,5001 · RTSP 554 · 端口段 20000/20099）；',
	'   - 来源限制（可选）；保存时拼成 entries 提交 POST /rules/save',
	'4. 全局开关：启用 / 关闭 IPv6 白名单（POST /settings）',
	'5. 「重新应用」「刷新前缀」按钮（POST /apply、POST /refresh）',
	'6. 错误处理：显示 error 字段；401 提示 token 失效',
	'7. 设置里保存 Base URL 和 token',
	'',
	'请严格按以上接口开发，不要假设其它端点或字段。'
].join('\n');

function buildAiPrompt() {
	return AI_TEMPLATE
		.replace(/\{\{BASE\}\}/g, apiBase())
		.replace(/\{\{TOKEN\}\}/g, state.token || '(token 未加载)')
		.replace(/\{\{PREFIX\}\}/g, state.prefix || '');
}

function showAiModal() {
	var text = buildAiPrompt();
	copyText(text);
	var ta = E('textarea', { style: 'width:100%;height:320px;font-family:monospace;font-size:12px', readonly: 'readonly' }, text);
	ui.showModal('AI 接入', [
		E('p', { style: 'font-size:12px;color:#888', text: '已复制到剪贴板，直接粘给另一个 AI 即可（内容含 token，只发给信任的工具）。' }),
		ta,
		E('div', { style: 'display:flex;justify-content:flex-end;gap:8px;margin-top:10px' }, [
			E('button', { class: 'btn cbi-button', onclick: function() { copyText(text); } }, '再次复制'),
			E('button', { class: 'btn cbi-button cbi-button-apply', onclick: function() { ui.hideModal(); } }, '关闭')
		])
	]);
}

function openAiModal() {
	if (state.token) { showAiModal(); return; }
	callToken().then(function(r) {
		state.token = (r && r.token) || '';
		showAiModal();
	}).catch(function() { showAiModal(); });
}

/* ---------------- view ---------------- */

var styleEl = null;

return view.extend({
	load: function() {
		return Promise.all([ callStatus(), callRules(), callLogs(), callToken(), uci.load('ipv6wl') ]).then(function(r) {
			state.status = r[0] || {};
			state.rules = (r[1] && r[1].rules) || [];
			state.logs = (r[2] && r[2].logs) || [];
			state.token = (r[3] && r[3].token) || '';
			state.prefix = state.status.prefix || '';
			return true;
		});
	},

	render: function() {
		rootEl = E('div', { class: 'ipv6wl-page' });
		if (!document.getElementById('ipv6wl-style')) {
			styleEl = E('style', { id: 'ipv6wl-style' },
				'.ipv6wl-tag{font-size:11px;padding:1px 6px;border-radius:999px;display:inline-block;margin-right:4px}' +
				'.ipv6wl-tag-allow{background:rgba(29,158,117,.16);color:#085041}' +
				'.ipv6wl-tag-block{background:rgba(226,75,74,.16);color:#791F1F}');
			document.head.appendChild(styleEl);
		}
		buildInto(rootEl);
		return rootEl;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
