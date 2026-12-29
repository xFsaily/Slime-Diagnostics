// Both ZIP writers embed these UTF-8 files. Keep the human tables and machine
// dictionary on the same definitions, with no device data or paths in examples.
const field = (type, description, unit) => ({ type, description, unit });
const str = (description) => field('string', description);
const num = (description, unit) => field('number', description, unit);
const int = (description, unit) => field('integer', description, unit);
const bool = (description) => field('boolean', description);
const utc = (description) => field('string', description, 'ISO 8601 UTC');
const axes = (prefix, suffix, description, unit) =>
  Object.fromEntries(
    ['x', 'y', 'z'].map((axis) => [
      prefix + '_' + axis + '_' + suffix,
      num(description + '，' + axis.toUpperCase() + ' 轴', unit),
    ])
  );

function guides(schema, sections) {
  const lines = [
    '# Slime Diagnostics · ' + schema.title,
    '',
    '本包采用 UTF-8。JSONL 每个非空行都是一个独立的 JSON 对象。schema.json 是配套字段字典，字段名区分大小写。',
    '字段类型指解析后的值。字段缺失、空白或 null 表示未知或不适用，保留真实的 0 和 false。遇到新字段或新版本请先核对格式。',
    '',
  ];
  for (const [title, notes] of Object.entries(sections)) {
    lines.push('## ' + title, '', ...notes.map((note) => '- ' + note), '');
  }
  for (const [name, group] of Object.entries(schema.tables)) {
    lines.push(
      '## ' + name,
      '',
      group.description,
      '',
      '| 字段 | 类型 | 单位或格式 | 含义 |',
      '| --- | --- | --- | --- |'
    );
    for (const [key, info] of Object.entries(group.fields)) {
      lines.push(
        ['', '`' + key + '`', info.type, info.unit || '—', info.description, '']
          .join(' | ')
          .trim()
      );
    }
    lines.push('');
  }
  return {
    'README.md': Buffer.from(lines.join('\n')),
    'schema.json': Buffer.from(
      JSON.stringify(
        {
          dictionary_version: 1,
          encoding: 'UTF-8',
          ...schema,
          notes: sections,
        },
        null,
        2
      ) + '\n'
    ),
  };
}

const summary = {
  format: int(
    '普通包数据格式。有 CSV 采样时为 4，其他情况为 1。与字典版本无关'
  ),
  source: str('导出入口，desktop 为桌面端，preview 为预览端'),
  exported: utc('生成诊断包的时间'),
  since: utc('普通事件和双板记录的筛选起点，通常为导出前 7 天'),
  tracker_since: utc('追踪器采样筛选起点，按 UTC 自然日计算'),
  tracker_retention_days: int('追踪器采样保留天数，含当天', '天'),
  compact_budget_bytes: int('紧凑采样的源数据读取上限', 'B'),
  compact_first: utc('CSV 中最早的采样时间'),
  compact_last: utc('CSV 中最后的采样时间'),
  events: int('timeline.jsonl 事件行数'),
  samples: int('全部采样行数，含旧版记录'),
  tracker_interval_seconds: int('主要采样周期，混合导出时按 CSV 计', 's'),
  tracker_profiles: int('设备资料条目数，同一硬件可能有多条资料'),
  legacy_samples: int('旧版 trackers.jsonl 采样行数'),
  legacy_interval_seconds: int('旧版采样周期', 's'),
  tests: int('导出的双板日志文件数，含中途结束的测试'),
  identifiers: int('本包中分配的设备代号数，含不同类型的标识'),
  truncated: int('因读取上限或短读产生的截断计数'),
  skipped: int('因读取或解析失败等跳过的次数，可能涉及整份文件或单行'),
  note: str('导出器附注'),
};
const profile = {
  profile: int('本包内的设备资料编号，关联 CSV 的同名列'),
  hardwareId: str('硬件 ID 代号，可能为空'),
  tracker_id: int('没有可用硬件 ID 时的运行期编号，重启后可能复用'),
  serial: str('HID 来源的序列号代号，无线时通常属于接收器'),
  sensor: int('同一设备上的传感器编号'),
  mode: str('连接方式，wireless、usb、hid 或 udp'),
  imu: str('惯性传感器型号'),
  mag: str('磁力计状态'),
  board: str('主板类型'),
  mcu: str('主控类型'),
  version: str('固件版本'),
  firmware_date: str('固件生成日期，YYYY-MM-DD'),
  position: str('佩戴部位，UNASSIGNED 表示未分配'),
  ...axes('mount', 'deg', '手动安装方向', '°'),
  ...axes('mount_fix', 'deg', '安装校准修正', '°'),
  filter_mode: str('生效的滤波模式'),
  filter_amount: num('滤波强度'),
  drift_requested: bool('配置请求启用漂移补偿'),
  drift_allowed: bool('设备允许漂移补偿'),
  drift_active: bool('漂移补偿实际启用'),
  drift_prediction: bool('漂移预测设置'),
  drift_amount: num('漂移补偿强度'),
  drift_max_resets: int('漂移补偿的最大重置次数'),
  stay_enabled: bool('启用持续校准'),
  hide_yaw_correction: bool('隐藏航向修正'),
};
const sample = {
  time: utc('采样时刻'),
  profile: profile.profile,
  hardwareId: profile.hardwareId,
  status: str('采样时的状态，OK 或 BUSY'),
  tps: num('SlimeVR 显示的更新速率，可能暂时保留旧值', '次/s'),
  rssi_dbm: num('最近信号强度，负值越接近 0 通常越强', 'dBm'),
  received: int('最近统计窗口内收到的包数'),
  lost: int('最近统计窗口内丢失的包数'),
  loss_pct: num('最近统计窗口的丢包百分数，2 表示 2%', '%'),
  battery_pct: num('电池电量', '%'),
  voltage_v: num('电池电压', 'V'),
  temperature_c: num('温度', '°C'),
  ping_ms: num('通信延迟', 'ms'),
  calibrated: bool('设备上报的静止校准完成标志'),
  pose_count: int('本采样窗口的有效姿态数'),
  pose_age_ms: num('距最近有效姿态的时间，从未收到时为空', 'ms'),
  max_gap_ms: num('相邻有效姿态最大间隔，以后一帧所在窗口为准', 'ms'),
  rssi_min_dbm: num('本窗口内最弱信号', 'dBm'),
  rssi_max_dbm: num('本窗口内最强信号', 'dBm'),
  rotation_delta_deg: num('本窗口相邻四元数的最大转角', '°'),
  accel_delta_ms2: num('本窗口相邻加速度向量差的最大长度', 'm/s²'),
  hid_reports: int('本窗口归属此传感器的 HID 报告数'),
  rx_trackers: int('该接收器下在线采样的传感器数'),
  rx_reports: int('该接收器下本窗口 HID 报告合计'),
  rx_poses: int('该接收器下本窗口有效姿态合计'),
  ...axes('rot', 'deg', '最新原始姿态，欧拉角顺序 YZX', '°'),
  ...axes('accel', 'ms2', '最新加速度', 'm/s²'),
  ...axes('mag', 'mg', '最新磁场', 'mG'),
  mag_mg: num('磁场向量长度', 'mG'),
  battery_remaining_s: num('设备估计的剩余续航', 's'),
  windows_hit: int('本窗口最后一组有效无线状态中的命中次数'),
  windows_missed: int('同组无线状态中的错过次数'),
  yaw_correction_deg: num('持续校准的有符号航向修正，隐藏时仍可记录', '°'),
  filter_delta_deg: num('滤波器输入与输出姿态间的夹角', '°'),
  stay_locked: int('静止锁定，1 为已锁定，0 为未锁定'),
  locked_error_deg: num('静止锁定误差', '°'),
  center_error_deg: num('中心误差', '°'),
  neighbor_error_deg: num('相邻追踪器误差', '°'),
};
const event = {
  time: utc('事件发生时间'),
  event: str('事件名，决定其余字段的含义'),
  request_id: int('一次操作的请求编号，按事件类别和相近时间关联'),
  status: str('事件状态或结果码'),
  previous: str('变化前状态'),
  stage: str('当前阶段'),
  action: str('操作或按钮动作'),
  error: str('错误类别'),
  reason: str('触发原因或诊断线索'),
  count: int('事件计数，含义取决于事件及原因'),
  elapsed_ms: num('相对操作起点或异常持续时长', 'ms'),
  port: str('当前设备或 A 板串口'),
  port_b: str('第二设备串口'),
  serial: str('设备序列号代号，含义随事件来源变化'),
  serial_a: str('A 板序列号代号'),
  serial_b: str('B 板序列号代号'),
  button_code: int('HID 按钮字节'),
  sleep_at_ms: int('预计休眠时间', 'Unix ms'),
  uptime_s: num('设备本次运行时长', 's'),
  previous_uptime_s: num('上一次读到的运行时长', 's'),
  automatic: bool('自动触发'),
  receiver: bool('设备是否为接收器'),
  receiverVersion: str('接收器固件版本'),
  trackerChannel: int('追踪器信道，可能由频率换算'),
  slot: int('接收器配对编号，从 0 开始，缺失表示未知或不在列表中'),
  trackerMHz: int('追踪器上报频率 MHz，可能处于搜索阶段'),
  receiverMHz: int('接收器上报频率 MHz'),
  canAdd: bool('支持 add 登记'),
  canTune: bool('追踪器提供 channel 指令'),
  sameReceiver: bool('追踪器记录与选定接收器一致'),
  suppressed: int('本段合并的重复休眠改期通知数'),
  receiverChannel: int('接收器信道'),
  reports: int('配对观察期间追踪器报告数'),
  peers: int('已配对设备数'),
  activePeers: int('观察到姿态的设备数'),
  receiverSeen: bool('观察到目标接收器'),
  otherReceiver: bool('从其他接收器看到姿态'),
  slotConflict: bool('发现槽位冲突'),
  product: int('USB 产品编号'),
  ports: int('串口数量'),
  receivers: int('接收器数量'),
  drives: int('磁盘数量'),
  command: str('命令类别，不含原始参数'),
  code: int('返回码或系统错误码'),
  target: str('固件编译目标'),
  bytes: int('数据大小', 'B'),
  size: int('刷机所选文件大小', 'B'),
  startAddress: int('固件写入起点'),
  endAddress: int('固件写入范围的末端'),
  area: str('界面区域'),
  pose: int('当前摆法编号'),
  completed: int('已完成的摆法数量'),
  mode: str('当前操作或连接模式，按事件解释'),
  role: str('A、B 或交叉对照角色'),
  grade: str('链路等级'),
  result: str('诊断结果'),
  signal: str('信号状态'),
  step: int('涉及的摆法编号'),
  total: int('比较总数'),
  good: num('摆法达到良的参考值', 'dBm'),
  referenceB: bool('将 B 作为参考板'),
};
const direction = {
  sent: int('该方向发出的包数'),
  received: int('该方向收到的包数'),
  lost: int('该方向发出减去收到'),
  loss_pct: num('100 × lost / sent，未发包时无定义', '%'),
  rssi_dbm: num('收到的包的平均信号强度，未收到时可能缺失', 'dBm'),
};
const rf = {
  time: event.time,
  event: event.event,
  request_id: event.request_id,
  elapsed_ms: num('距本次测试开始的时长', 'ms'),
  mode: str('测试模式或轮次模式'),
  stage: event.stage,
  board_a: field('object', 'A 板的 port 和 serial'),
  board_b: field('object', 'B 板的 port 和 serial'),
  board: str('本行来源板。rf_round 中是发起板 A 或 B'),
  port: event.port,
  serial_a: event.serial_a,
  serial_b: event.serial_b,
  serial: event.serial,
  fields: field(
    'object',
    'radio_info 记录 device 代号、channel 信道和 tx_dbm 发射功率。rf_selftest 的 chip、usb、radio 表示芯片编号、USB 和无线初始化的检查结果。rf_diagnostics 按 run 和 role 记录 invalid 无效包、rejected_ack 无效回包、crc 校验失败、overflow 固件队列溢出、fifo_full 底层接收缓冲满。各项可能重叠，请勿相加计算丢包。detail 是板端错误码。'
  ),
  channel: int('无线信道'),
  tx_dbm: num('发射功率', 'dBm'),
  ack_rssi: bool('支持回程信号测量'),
  baud: int('串口波特率', 'Bd'),
  dtr: bool('设置 DTR 的返回值'),
  rts: bool('设置 RTS 的返回值'),
  run: int('轮次编号'),
  first_run: int('起始轮次编号'),
  guide_step: int('摆法编号，见摆法表'),
  remaining_ms: int('该阶段剩余时间', 'ms'),
  forward: field('object', '本轮发起板发往另一板'),
  return: field('object', '本轮另一板回传给发起板'),
  a_to_b: field('object', '固定方向 A 发 B 收'),
  b_to_a: field('object', '固定方向 B 发 A 收'),
  stop_reason: str('停止原因'),
  error: event.error,
  error_port: str('出错的串口'),
};
const placements = [
  '贴近并排同向',
  '贴近端对端',
  '贴近垂直交叉',
  '7 cm 并排同向',
  '7 cm 端对端',
  '7 cm 垂直交叉',
];

/** @param {string[]} columns @param {number} format */
export function diagnosticGuide(columns, format) {
  return guides(
    {
      archive: 'diagnostics',
      title: '普通诊断日志',
      format,
      files: {
        'summary.json': { format: 'json', table: 'summary' },
        'timeline.jsonl': {
          format: 'jsonl',
          table: 'event',
          optional_fields_from: ['profile', 'sample'],
        },
        'trackers.csv': {
          format: 'csv',
          optional: true,
          table: 'sample',
          columns,
          header: true,
          delimiter: ',',
          null_value: '',
          interval_seconds: 1,
        },
        'tracker-devices.jsonl': {
          format: 'jsonl',
          optional: true,
          table: 'profile',
          key: 'profile',
        },
        'trackers.jsonl': {
          format: 'jsonl',
          optional: true,
          table: 'event',
          optional_fields_from: ['profile', 'sample'],
          interval_seconds: 5,
        },
        'rf-tests/run-*.jsonl': {
          format: 'jsonl',
          optional: true,
          table: 'rf',
          direction_fields: ['forward', 'return', 'a_to_b', 'b_to_a'],
          direction_table: 'direction',
        },
      },
      joins: [['trackers.csv.profile', 'tracker-devices.jsonl.profile']],
      placements: Object.fromEntries(
        placements.map((label, i) => [i + 1, label])
      ),
      tables: {
        summary: {
          description: 'summary.json · 本次导出范围和完整性',
          fields: summary,
        },
        sample: {
          description:
            'trackers.csv · 每行一个在线传感器的采样。按首行列名读取。',
          fields: Object.fromEntries(columns.map((key) => [key, sample[key]])),
        },
        profile: {
          description: 'tracker-devices.jsonl · 每行一套设备与配置资料。',
          fields: profile,
        },
        event: {
          description:
            'timeline.jsonl · 每行一个事件。追踪器事件还可包含 sample 和 profile 表中的同名字段。',
          fields: event,
        },
        rf: {
          description:
            'rf-tests/run-*.jsonl · 每个文件对应一次测试请求，字段随事件变化。',
          fields: rf,
        },
        direction: {
          description:
            '双板测试中 forward、return、a_to_b 和 b_to_a 四种对象的内部字段。',
          fields: direction,
        },
      },
    },
    {
      从哪里开始: [
        '先读 summary.json。truncated 或 skipped 非零时说明记录可能不全。确认导出范围覆盖问题时段，再按 UTC 时间查 timeline.jsonl。',
        '只有存在对应数据时才会出现采样、设备资料或双板文件。旧版 trackers.jsonl 每 5 秒一条 tracker.sample，和新版 CSV 分开读取。两者同时存在时按 time 对齐。',
        '把 trackers.csv 的 profile 关联到 tracker-devices.jsonl 的 profile，取出 sensor、serial 和 mode。按 hardwareId 与 sensor 分组，再按 time 排序。同一设备跨天、重启或换配置后可有多个 profile。',
        '设备代号仅限本包。无线模式中 serial 通常是接收器，多个追踪器可以共用。硬件 ID 和 USB 序列号不能直接互换。没有可靠标识时保留分组，不按串口号猜测设备身份。',
        '本包仍含时间、动作、佩戴部位和设备状态。没有原始串口对话，也没有深度录制。分享前请确认内容。',
      ],
      排查掉线和动作异常: [
        '在 tracker.status 变化前后对照 pose_count、pose_age_ms、max_gap_ms。tracker.pose_stalled 表示约 2 秒未收到有效姿态，tracker.pose_recovered 表示恢复。收到姿态但角度不变可能只是静止。',
        'received、lost、loss_pct 是采样时已有的统计快照，不能逐行相加。nRF 旧式 HID 状态包中收包、丢包和两项窗口计数各占 1 字节，内部 16 位计数超过 255 时高位未传输，无法还原。收包和丢包均为 0 时无有效丢包率。windows_hit 和 windows_missed 也只取本秒最新的有效状态对，两者同时为 0 时留空。rx_* 按 time 和接收器 serial 每组仅填一次。',
        'receiver.group_loss 提示同接收器多台设备短时间内掉线。tracker.pose_jump 提示相邻姿态间隔不超过 50 ms 且转角至少 90°。先排除同时关机、快速转动和休眠，单条事件不足以判定板子损坏。',
        'tracker.sleep_requested、tracker.sleep_cancelled、tracker.sleep_due 和 tracker.wake 用于核对休眠。tracker.restart_suspected 表示设备运行时长回退。tracker.button 的 single、double、held 分别对应单击、双击和按住。',
        'monitor.missed 的 reason 和 count 说明采样或写入遗漏。检查 server.unclean_exit 以及重启时间。空白区间也可能来自监控关闭、设备不在线或日志截断。',
        '配对问题按 request_id 和时间查 pair.step、pair.progress 与 pair.diagnosis。pair.step 的 command/result 是脱敏后的操作和结果，list 的 count/slot 为列表长度和目标编号，set 的 mode 区分配对码和地址加编号。写入回读成功后仍需核实无线姿态。请核对信道、槽位和有效姿态。区分观察到的事实、可能原因和需要补测的条件。',
      ],
      分析双板无线测试: [
        '从 test_requested 读取 board_a、board_b 和模式，用 test_finished 检查是否完成。run 文件编号是导出顺序，实际先后看 time。没有结束记录时注明结果不完整。',
        '摆法表按 guide_step 编号。' +
          placements.map((label, i) => i + 1 + ' ' + label).join('，') +
          '。三摆法初测用 2、5、6，完整评测用 1 至 6。',
        '比较摆法时选 event=stage 且 stage=GUIDE_STEP_COMPLETE 的 a_to_b 和 b_to_a。GUIDE_MEASURE 是累计进度，LIVE 可能包含前一轮的计数，不要重复相加。',
        '查瞬时波动时用 rf_round。board=A 时 forward 是 A → B，board=B 时 forward 是 B → A。return 是回程，其 sent 取决于正程实际收到的包数。',
        'rf_recover_session 表示清理上次残留的测试状态。rf_result_query 只补查一次同一轮缓存，rf_result_recovered 表示成功取回。自检不发射无线包，不能判断天线好坏。溢出或回包不匹配时应先复测。',
        '复算引导测试时按 guide_step 和 board 分组，只统计完整轮次的 forward。RSSI 用有读数的 received 加权，丢包率为 100 × Σlost / Σsent。分母为零时留空。单对测试难以分离两端收发能力，可用第三块板交叉验证。',
      ],
    }
  );
}
const quaternion = ['qw', 'qx', 'qy', 'qz'];
const acceleration = ['ax', 'ay', 'az'];
const magnetic = ['mx', 'my', 'mz'];
const vectors = {
  pose_accel: { packets: [1, 2, 7], values: [...quaternion, ...acceleration] },
  pose_mag: { packets: [4], values: [...quaternion, ...magnetic] },
  pose_udp: { values: quaternion },
  accel_udp: { values: acceleration },
  mag_udp: { values: magnetic },
};
const micros = int('相对本文件起点的单调时钟偏移', 'µs');
const sourceSerial = str('原始 HID 来源序列号，无线时为接收器，可能缺失');

export function deepGuide() {
  return guides(
    {
      archive: 'deep',
      title: '深度调试日志',
      files: {
        'deep-*.jsonl.gz': {
          format: 'jsonl',
          compression: 'gzip',
          record_version: 1,
          records: {
            header: { has: ['version', 'utc'] },
            hid: { has: ['us', 'hid'] },
            frame: { has: ['us', 'type', 'values'] },
            footer: { has: ['end_us'] },
          },
        },
      },
      time: { origin: 'utc', offset: 'us', ticks_per_second: 1000000 },
      frame_types: vectors,
      units: { quaternion: 'unitless', acceleration: 'm/s²', magnetic: 'mG' },
      tables: {
        header: {
          description: '每份录制的首行。先读 version，再按版本解释其余行。',
          fields: {
            version: int('录制格式版本。此说明适用版本 1'),
            utc: utc('本次录制起点'),
            timeUnit: str('时间偏移单位，us 表示微秒'),
            hid: str('原始字节的编码方式，值为 base64'),
            quaternion: str('姿态四元数顺序 wxyz'),
            accel: str('加速度单位 m/s2'),
            mag: str('磁场单位 mG，毫高斯'),
          },
        },
        hid: {
          description: '一次 HID 读取，行中同时含 us 和 hid。',
          fields: {
            us: micros,
            serial: sourceSerial,
            vid: int('USB 厂商编号，十进制'),
            pid: int('USB 产品编号，十进制'),
            hid: str(
              '一整批原始输入字节的 Base64，可能含多个包、注册信息和填充'
            ),
          },
        },
        frame: {
          description:
            '由 type 确定 values 的长度和顺序。UDP 行的 HID 专属字段可能为 null 或省略。',
          fields: {
            us: micros,
            hardwareId: str('设备原始硬件标识，可能缺失'),
            serial: sourceSerial,
            sensor: int('设备内的传感器编号'),
            slot: int('来源 HID 设备下的槽位编号'),
            type: str('姿态或向量类型，详见 frame_types'),
            packet: int('原始 HID 包类型编号，不是包序号'),
            values: field(
              'number[]',
              '按下表解读的四元数或三轴向量，可同时包含两者'
            ),
          },
        },
        frame_types: {
          description:
            'values 从左到右的顺序。q 是无量纲四元数，a 是加速度（m/s²），m 是磁场（mG）。',
          fields: Object.fromEntries(
            Object.entries(vectors).map(([key, v]) => [
              key,
              field(
                'number[' + v.values.length + ']',
                v.values.join(', ') +
                  (v.packets ? '。HID 类型 ' + v.packets.join('、') : '。UDP')
              ),
            ])
          ),
        },
        footer: {
          description: '正常保存的末行，按文件分别核对。',
          fields: {
            end_us: int('录制结束偏移', 'µs'),
            reports: int('已保存的 HID 读取行数，每批计一次'),
            frames: int(
              '已保存的 type 以 pose 开头的行数，独立加速度和磁场行不计入'
            ),
            dropped: int(
              '深度写入队列满时未能入队的记录总数，含 HID 读取和动作记录'
            ),
          },
        },
      },
    },
    {
      按文件读取: [
        'ZIP 中每个 deep-*.jsonl.gz 对应一次录制。先解开 ZIP，再按 GZIP 解压各文件，用 UTF-8 逐行读 JSON。大文件建议流式读取。原始设备标识、HID 和动作未脱敏，分享前请检查。',
        '用首行 utc 加 us 微秒还原 UTC 时间，例如 us=1500000 表示开始后 1.5 秒。每个文件都从自己的起点计时。us 是服务端采集偏移，不能直接当设备时钟。',
        '首行 hid 是编码说明。只有同时包含 us 与 hid 的行才是原始数据。含 type 和 values 的行是解码后的帧。含 end_us 的行是结束统计。',
        '检查 GZIP 能否读到结尾，核对 reports、frames、dropped。若缺末行、解压报错或计数不符，标记为可能不完整。dropped 只衡量本机录制队列遗漏，不能用来估计无线丢包率。',
      ],
      '分析动作与原始 HID': [
        '分析动作优先按 hardwareId 和 sensor 分组，按 us 排序。HID 可用 serial 和 slot 辅助区分来源。换接收器、重新注册或缺少标识时不要直接合并。普通诊断包的设备代号无法直接对应原始 ID。',
        '分析姿态间隔时仅取 pose_accel、pose_mag 和 pose_udp，按相邻时间差除以 1000 得到毫秒。q 与 −q 表示同一姿态。这里是服务端传感器输入，无法直接还原最终人体骨骼。',
        '当前桌面端按 16 字节拆分 Base64 解码后的数据。长度不是 16 的倍数时单独标记。每段第 0 字节为包类型，第 1 字节为槽位。类型 255 是注册包，偏移 2 至 7 为小端硬件地址，按 serial 与槽位跟踪后续注册。',
        '类型 1 和 4 的原始四元数按 x、y、z、w 排列，偏移 2 起为小端有符号 Q15。类型 2 和 7 使用压缩姿态编码。解码后 values 里的四元数已做坐标转换，按 w、x、y、z 读取。',
        '一次读取可能产生多帧，也可能只有状态、注册或填充。原始批次和姿态行没有逐条对应编号，不要把两者相加或要求时间戳完全相同。只看到接收端收到的内容，单份日志不足以定位无线故障在哪一端。',
      ],
    }
  );
}
