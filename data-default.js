window.COURSEFLOW_DEFAULTS = (function () {
  const PERIODS = [
    { num: 1, start: '08:00', end: '08:45' },
    { num: 2, start: '08:50', end: '09:35' },
    { num: 3, start: '09:50', end: '10:35' },
    { num: 4, start: '10:40', end: '11:25' },
    { num: 5, start: '11:30', end: '12:15' },
    { num: 6, start: '14:00', end: '14:45' },
    { num: 7, start: '14:50', end: '15:35' },
    { num: 8, start: '15:50', end: '16:35' },
    { num: 9, start: '16:40', end: '17:25' },
    { num: 10, start: '17:30', end: '18:15' },
    { num: 11, start: '19:00', end: '19:45' },
    { num: 12, start: '19:50', end: '20:35' },
    { num: 13, start: '20:40', end: '21:25' },
    { num: 14, start: '21:30', end: '22:15' }
  ];

  // Low-saturation, refined Nordic/Morandi-inspired palette
  const COURSE_COLORS = [
    '#9a7fd1', // 雾紫
    '#4d9e8e', // 青松
    '#5e9e5c', // 苔绿
    '#c26989', // 莓红
    '#6f7fd4', // 鸢尾蓝
    '#c46e73', // 陶红
    '#b5875f', // 暖棕
    '#ada055', // 橄榄金
    '#5c94c8', // 晴灰蓝
    '#cc855c'  // 赭橙
  ];

  function createInitialState() {
    return {
      version: 2,
      semester: {
        name: '2026秋季',
        startDate: '2026-09-07',
        totalWeeks: 19
      },
      settings: {
        theme: 'light',
        uiVersion: 4,
        showWeekends: true,
        showEveningPeriods: false,
        stayInTray: false
      },
      periods: PERIODS,
      courses: [
        {
          id: 'c-math',
          name: '工科数学分析（1）',
          shortName: '工科数分(1)',
          color: '#9a7fd1',
          teacher: '王进良',
          note: '课程代码 B090011021 · 教师：王进良',
          slots: [
            { id: 's-math-1', day: 1, start: 3, end: 4, location: 'J3-210', weeks: '2-17' },
            { id: 's-math-2', day: 3, start: 3, end: 5, location: 'J3-210', weeks: '2-17' }
          ]
        },
        {
          id: 'c-linalg',
          name: '线性代数',
          shortName: '线性代数',
          color: '#4d9e8e',
          teacher: '滕岩梅',
          note: '课程代码 B090011037 · 教师：滕岩梅',
          slots: [
            { id: 's-la-1', day: 2, start: 3, end: 5, location: 'J3-212', weeks: '2-17' }
          ]
        },
        {
          id: 'c-draw',
          name: '工程图学(1)',
          shortName: '工程图学(1)',
          color: '#5e9e5c',
          teacher: '汤志东, 韩先国',
          note: '课程代码 B070012001 · 教师：汤志东, 韩先国',
          slots: [
            { id: 's-draw-1', day: 1, start: 6, end: 7, location: 'J5-402', weeks: '2-4,6' },
            { id: 's-draw-2', day: 1, start: 6, end: 7, location: '机房', weeks: '7-14' },
            { id: 's-draw-3', day: 4, start: 6, end: 7, location: 'J5-402', weeks: '2-3,5-17' }
          ]
        },
        {
          id: 'c-mech',
          name: '机械工程技术训练B',
          shortName: '机械技术训练',
          color: '#c26989',
          teacher: '齐海涛, 孙英蛟',
          note: '课程代码 B300012001 · 10-17周实训',
          slots: [
            { id: 's-mech-1', day: 5, start: 1, end: 2, location: 'SH3-103', weeks: '10-17' },
            { id: 's-mech-2', day: 5, start: 3, end: 8, location: 'SH4-401', weeks: '10-17' }
          ]
        },
        {
          id: 'c-xigai',
          name: '习近平新时代中国特色社会主义思想概论',
          shortName: '习思想概论',
          color: '#6f7fd4',
          teacher: '江天雨, 金蓉',
          note: '课程代码 B280021002 · 教师：江天雨 / 金蓉',
          slots: [
            { id: 's-xg-1', day: 2, start: 8, end: 9, location: 'J5-301', weeks: '2-17' }
          ]
        },
        {
          id: 'c-eng-read',
          name: '英语阅读（1）',
          shortName: '英语阅读(1)',
          color: '#cc855c',
          teacher: '陈静',
          note: '课程代码 B120013011 · 2-9周 · 教师：陈静',
          slots: [
            { id: 's-engr-1', day: 2, start: 1, end: 2, location: 'J1-306', weeks: '2-9' }
          ]
        },
        {
          id: 'c-eng',
          name: '英语口语（1）',
          shortName: '英语口语(1)',
          color: '#b5875f',
          teacher: '李蒙',
          note: '课程代码 B120013016 · 10-17周 · 教师：李蒙',
          slots: [
            { id: 's-eng-1', day: 2, start: 1, end: 2, location: 'J1-304', weeks: '10-17' }
          ]
        },
        {
          id: 'c-pe',
          name: '体育（1）',
          shortName: '体育(1)',
          color: '#c46e73',
          teacher: '王晨',
          note: '课程代码 B310023001 · 教师：王晨',
          slots: [
            { id: 's-pe-1', day: 1, start: 1, end: 2, location: '排球场', weeks: '2-17' }
          ]
        },
        {
          id: 'c-aero',
          name: '空天材料认知与实践',
          shortName: '空天材料认知',
          color: '#ada055',
          teacher: '程序, 康鹏, 王志坚, 郑瑞晓, 孙井永',
          note: '课程代码 B010026004 · 第2,6,8,14周周三 9-10节 J0-001，11-14节实践',
          slots: [
            { id: 's-aero-1', day: 3, start: 9, end: 10, location: 'J0-001', weeks: '2,6,8,14' },
            { id: 's-aero-2', day: 3, start: 11, end: 14, location: '实践', weeks: '2,6,8,14' }
          ]
        },
        {
          id: 'c-cprog',
          name: 'C语言程序设计',
          shortName: 'C语言程序设计',
          color: '#5c94c8',
          teacher: '邓志诚',
          note: '课程代码 B370012003 · 教师：邓志诚 · 2-3,5-10周',
          slots: [
            { id: 's-cp-1', day: 4, start: 8, end: 12, location: 'J5-106', weeks: '2-3,5-10' }
          ]
        },
        {
          id: 'c-natsec',
          name: '国家安全（1）',
          shortName: '国家安全(1)',
          color: '#4d9e8e',
          teacher: '苗建军',
          note: '课程代码 B140024007 · 教师：苗建军 · 第8,16周',
          slots: [
            { id: 's-ns-1', day: 3, start: 6, end: 7, location: 'J3-312', weeks: '8,16' }
          ]
        },
        {
          id: 'c-qihang',
          name: '《启航学堂》新生入学教育课程B',
          shortName: '启航学堂B',
          color: '#6f7fd4',
          teacher: '王巍, 李时宇, 李非',
          note: '课程代码 B370026018 · 单周周三 6-7节',
          slots: [
            { id: 's-qh-1', day: 3, start: 6, end: 7, location: 'SH3-107', weeks: '3,5,7,9,11,13,15' },
            { id: 's-qh-2', day: 5, start: 11, end: 12, location: '线上/待定', weeks: '1' }
          ]
        },
        {
          id: 'c-newera',
          name: '新时代实践教育（1）',
          shortName: '新时代实践(1)',
          color: '#9a7fd1',
          teacher: '徐亚军',
          note: '课程代码 B280021019 · 第7,9周 · 教师：徐亚军',
          slots: [
            { id: 's-ne-1', day: 3, start: 8, end: 9, location: 'J3-201', weeks: '7,9' }
          ]
        },
        {
          id: 'c-psy',
          name: '心理健康（1）',
          shortName: '心理健康(1)',
          color: '#c26989',
          teacher: '冯骥',
          note: '课程代码 BA70024037 · 第2周 · 教师：冯骥',
          slots: [
            { id: 's-psy-1', day: 3, start: 6, end: 7, location: 'J5-102', weeks: '2' }
          ]
        }
      ],
      tasks: [
        {
          id: 't-buaa-natsec',
          courseId: 'c-natsec',
          title: '国家安全（1）实践作业',
          priority: 'high',
          status: 'todo',
          dueDate: '2026-12-30',
          note: '智学北航作业库未交作业（系统截止 2026-12-31，通知建议 12月30日前提交；支持文本或文件上传，满分25分）',
          subtasks: [],
          createdAt: new Date().toISOString(),
          completedAt: null,
          isSample: false
        }
      ],
      exams: [
        {
          id: 'e-draw',
          courseId: 'c-draw',
          title: '工程图学(1)',
          date: '2027-01-04',
          time: '15:40 - 17:40',
          location: 'J3-312',
          week: 18,
          courseType: '必修',
          examType: '期末考试',
          note: ''
        },
        {
          id: 'e-eng-read',
          courseId: 'c-eng-read',
          title: '英语阅读（1）',
          date: '2027-01-05',
          time: '08:00 - 09:30',
          location: 'J0-002',
          week: 18,
          courseType: '必修',
          examType: '期末考试',
          note: ''
        },
        {
          id: 'e-math',
          courseId: 'c-math',
          title: '工科数学分析（1）',
          date: '2027-01-07',
          time: '10:20 - 12:20',
          location: 'J3-107',
          week: 18,
          courseType: '必修',
          examType: '期末考试',
          note: ''
        },
        {
          id: 'e-xigai',
          courseId: 'c-xigai',
          title: '习近平新时代中国特色社会主义思想概论',
          date: '2027-01-08',
          time: '10:20 - 12:20',
          location: 'J3-106',
          week: 18,
          courseType: '必修',
          examType: '期末考试',
          note: ''
        },
        {
          id: 'e-linalg',
          courseId: 'c-linalg',
          title: '线性代数',
          date: '2027-01-11',
          time: '15:40 - 17:40',
          location: 'J3-311',
          week: 19,
          courseType: '必修',
          examType: '期末考试',
          note: ''
        }
      ]
    };
  }

  return {
    PERIODS,
    COURSE_COLORS,
    createInitialState
  };
})();
