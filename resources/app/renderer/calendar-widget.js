// 北京时间 (Asia/Shanghai, 24h) + 精准二十四节气 + 最近节日倒计时模块
(function (global) {
  // 二十四节气（按公历月顺序，每年 2 个，21世纪 C 值常数）
  const SOLAR_TERMS = [
    { name: '小寒', month: 1, c: 5.4055 },
    { name: '大寒', month: 1, c: 20.12 },
    { name: '立春', month: 2, c: 3.87 },
    { name: '雨水', month: 2, c: 18.73 },
    { name: '惊蛰', month: 3, c: 5.63 },
    { name: '春分', month: 3, c: 20.646 },
    { name: '清明', month: 4, c: 4.81 },
    { name: '谷雨', month: 4, c: 20.1 },
    { name: '立夏', month: 5, c: 5.52 },
    { name: '小满', month: 5, c: 21.04 },
    { name: '芒种', month: 6, c: 5.678 },
    { name: '夏至', month: 6, c: 21.37 },
    { name: '小暑', month: 7, c: 7.108 },
    { name: '大暑', month: 7, c: 22.83 },
    { name: '立秋', month: 8, c: 7.5 },
    { name: '处暑', month: 8, c: 23.13 },
    { name: '白露', month: 9, c: 7.646 },
    { name: '秋分', month: 9, c: 23.042 },
    { name: '寒露', month: 10, c: 8.318 },
    { name: '霜降', month: 10, c: 23.438 },
    { name: '立冬', month: 11, c: 7.438 },
    { name: '小雪', month: 11, c: 22.36 },
    { name: '大雪', month: 12, c: 7.18 },
    { name: '冬至', month: 12, c: 21.94 }
  ];

  // 2025-2035 农历主要节日精准公历日期表 [月, 日]
  const LUNAR_FESTIVALS_BY_YEAR = {
    2025: [
      { name: '春节', m: 1, d: 29 },
      { name: '元宵节', m: 2, d: 12 },
      { name: '端午节', m: 5, d: 31 },
      { name: '七夕', m: 8, d: 29 },
      { name: '中秋节', m: 10, d: 6 },
      { name: '重阳节', m: 10, d: 29 }
    ],
    2026: [
      { name: '春节', m: 2, d: 17 },
      { name: '元宵节', m: 3, d: 3 },
      { name: '端午节', m: 6, d: 19 },
      { name: '七夕', m: 8, d: 19 },
      { name: '中秋节', m: 9, d: 25 },
      { name: '重阳节', m: 10, d: 18 }
    ],
    2027: [
      { name: '春节', m: 2, d: 6 },
      { name: '元宵节', m: 2, d: 20 },
      { name: '端午节', m: 6, d: 9 },
      { name: '七夕', m: 8, d: 8 },
      { name: '中秋节', m: 9, d: 15 },
      { name: '重阳节', m: 10, d: 8 }
    ],
    2028: [
      { name: '春节', m: 1, d: 26 },
      { name: '元宵节', m: 2, d: 9 },
      { name: '端午节', m: 5, d: 28 },
      { name: '七夕', m: 8, d: 26 },
      { name: '中秋节', m: 10, d: 3 },
      { name: '重阳节', m: 10, d: 26 }
    ],
    2029: [
      { name: '春节', m: 2, d: 13 },
      { name: '元宵节', m: 2, d: 27 },
      { name: '端午节', m: 6, d: 16 },
      { name: '七夕', m: 8, d: 16 },
      { name: '中秋节', m: 9, d: 22 },
      { name: '重阳节', m: 10, d: 16 }
    ],
    2030: [
      { name: '春节', m: 2, d: 3 },
      { name: '元宵节', m: 2, d: 17 },
      { name: '端午节', m: 6, d: 5 },
      { name: '七夕', m: 8, d: 5 },
      { name: '中秋节', m: 9, d: 12 },
      { name: '重阳节', m: 10, d: 5 }
    ],
    2031: [
      { name: '春节', m: 1, d: 23 },
      { name: '元宵节', m: 2, d: 6 },
      { name: '端午节', m: 6, d: 24 },
      { name: '七夕', m: 8, d: 24 },
      { name: '中秋节', m: 10, d: 1 },
      { name: '重阳节', m: 10, d: 24 }
    ],
    2032: [
      { name: '春节', m: 2, d: 11 },
      { name: '元宵节', m: 2, d: 25 },
      { name: '端午节', m: 6, d: 12 },
      { name: '七夕', m: 8, d: 12 },
      { name: '中秋节', m: 9, d: 19 },
      { name: '重阳节', m: 10, d: 12 }
    ],
    2033: [
      { name: '春节', m: 1, d: 31 },
      { name: '元宵节', m: 2, d: 14 },
      { name: '端午节', m: 6, d: 1 },
      { name: '七夕', m: 8, d: 1 },
      { name: '中秋节', m: 9, d: 8 },
      { name: '重阳节', m: 10, d: 1 }
    ],
    2034: [
      { name: '春节', m: 2, d: 19 },
      { name: '元宵节', m: 3, d: 5 },
      { name: '端午节', m: 6, d: 20 },
      { name: '七夕', m: 8, d: 20 },
      { name: '中秋节', m: 9, d: 27 },
      { name: '重阳节', m: 10, d: 20 }
    ],
    2035: [
      { name: '春节', m: 2, d: 8 },
      { name: '元宵节', m: 2, d: 22 },
      { name: '端午节', m: 6, d: 10 },
      { name: '七夕', m: 8, d: 10 },
      { name: '中秋节', m: 9, d: 16 },
      { name: '重阳节', m: 10, d: 9 }
    ]
  };

  const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

  function getBeijingParts(now = new Date()) {
    // 强制转换为 UTC+8（北京时间）
    const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
    const bj = new Date(utcMs + 8 * 3600000);
    return {
      year: bj.getFullYear(),
      month: bj.getMonth() + 1,
      day: bj.getDate(),
      hour: bj.getHours(),
      minute: bj.getMinutes(),
      second: bj.getSeconds(),
      weekday: WEEKDAYS[bj.getDay()]
    };
  }

  function toDayStamp(y, m, d) {
    return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
  }

  function getSolarTermDay(year, term) {
    const y = year % 100;
    const leapAdjust = Math.floor((y - 1) / 4);
    const base = Math.floor(y * 0.2422 + term.c) - (term.month <= 2 ? leapAdjust : Math.floor(y / 4));
    return base;
  }

  function getSolarTermsForYear(year) {
    return SOLAR_TERMS.map((t) => {
      const d = getSolarTermDay(year, t);
      return { name: t.name, year, month: t.month, day: d, stamp: toDayStamp(year, t.month, d) };
    });
  }

  function getFestivalsForYear(year) {
    const qingming = getSolarTermDay(year, SOLAR_TERMS[6]);
    const list = [
      { name: '元旦', month: 1, day: 1 },
      { name: '清明节', month: 4, day: qingming },
      { name: '劳动节', month: 5, day: 1 },
      { name: '儿童节', month: 6, day: 1 },
      { name: '国庆节', month: 10, day: 1 },
      { name: '圣诞节', month: 12, day: 25 }
    ];
    const lunar = LUNAR_FESTIVALS_BY_YEAR[year] || [];
    for (const f of lunar) {
      list.push({ name: f.name, month: f.m, day: f.d });
    }
    return list.map((f) => ({
      name: f.name,
      year,
      month: f.month,
      day: f.day,
      stamp: toDayStamp(year, f.month, f.day)
    }));
  }

  let cachedDayKey = '';
  let cachedDayData = null;

  function computeDayCalendarData(p) {
    const pad = (n) => String(n).padStart(2, '0');
    const todayStamp = toDayStamp(p.year, p.month, p.day);

    // 节气计算（跨年兼容）
    const terms = [
      ...getSolarTermsForYear(p.year - 1),
      ...getSolarTermsForYear(p.year),
      ...getSolarTermsForYear(p.year + 1)
    ];
    let currentTerm = terms[0];
    let nextTerm = terms[terms.length - 1];
    let isTermToday = false;

    for (let i = 0; i < terms.length; i++) {
      if (terms[i].stamp === todayStamp) {
        currentTerm = terms[i];
        nextTerm = terms[i + 1] || terms[i];
        isTermToday = true;
        break;
      }
      if (terms[i].stamp < todayStamp) {
        currentTerm = terms[i];
      } else {
        nextTerm = terms[i];
        break;
      }
    }

    const nextTermDays = nextTerm.stamp - todayStamp;
    const termText = isTermToday
      ? `今日节气：${currentTerm.name}`
      : `${currentTerm.name} · 距${nextTerm.name} ${nextTermDays} 天`;

    // 最近节日倒计时（跨年兼容）
    const fests = [...getFestivalsForYear(p.year), ...getFestivalsForYear(p.year + 1)].sort(
      (a, b) => a.stamp - b.stamp
    );
    let todayFestival = null;
    let nextFestival = null;
    for (const f of fests) {
      if (f.stamp === todayStamp) {
        todayFestival = f;
      } else if (f.stamp > todayStamp) {
        nextFestival = f;
        break;
      }
    }

    const nextFestDays = nextFestival ? nextFestival.stamp - todayStamp : 0;
    let festivalText = '';
    if (todayFestival && nextFestival) {
      festivalText = `🎉 今天是${todayFestival.name} · 距${nextFestival.name} ${nextFestDays} 天`;
    } else if (nextFestival) {
      festivalText = `距${nextFestival.name}还有 ${nextFestDays} 天`;
    }

    return {
      dateFull: `${p.year}年${pad(p.month)}月${pad(p.day)}日 ${p.weekday}`,
      dateShort: `${pad(p.month)}/${pad(p.day)}`,
      termText,
      festivalText,
      festivalShort: todayFestival
        ? `🎉 ${todayFestival.name}`
        : nextFestival
        ? `距${nextFestival.name} ${nextFestDays}天`
        : ''
    };
  }

  function getBeijingCalendarInfo(now = new Date()) {
    const p = getBeijingParts(now);
    const pad = (n) => String(n).padStart(2, '0');
    const dayKey = `${p.year}-${p.month}-${p.day}`;
    if (dayKey !== cachedDayKey || !cachedDayData) {
      cachedDayKey = dayKey;
      cachedDayData = computeDayCalendarData(p);
    }

    return {
      time24: `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`,
      timeShort: `${pad(p.hour)}:${pad(p.minute)}`,
      ...cachedDayData
    };
  }

  global.VaultCalendar = { getBeijingCalendarInfo };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { getBeijingCalendarInfo };
  }
})(typeof window !== 'undefined' ? window : globalThis);
