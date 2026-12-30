'use strict';
'require view';
'require fs';
'require ui';

var CGI_URL = '/cgi-bin/stunlink/';

function svc(action) {
	return fs.exec('/etc/init.d/stunlink', [ action ]);
}

function ensureRunning() {
	return svc('running').then(function(res) {
		if (res.code === 0)
			return true;
		return svc('start').then(function() { return true; });
	}).catch(function() {
		return svc('start').then(function() { return true; })
			.catch(function() { return false; });
	});
}

return view.extend({
	load: function() {
		return ensureRunning();
	},

	render: function(running) {
		var holder = E('div', {
			'style': 'margin:-8px -8px 0 -8px'
		});

		function mountFrame() {
			holder.innerHTML = '';
			var frame = E('iframe', {
				'src': CGI_URL,
				'frameborder': '0',
				'style': 'display:block;width:100%;height:calc(100vh - 132px);min-height:620px;' +
					'border:0;border-radius:8px;background:#fff'
			});
			holder.appendChild(frame);
		}

		if (!running) {
			holder.appendChild(E('div', { 'class': 'alert-message warning' }, [
				E('strong', {}, _('服务未能启动。')),
				E('span', {}, ' ' + _('请检查 python3 相关依赖是否完整，或通过 SSH 执行 /etc/init.d/stunlink start 查看报错。'))
			]));
			return holder;
		}

		mountFrame();
		return holder;
	},
});
