/**
 * 虹启智AI指挥中心 - 数据库初始化脚本
 * 创建表结构并写入默认设置
 * 用法: pnpm db:init
 */

import { initDatabase, db, dbUtils, now } from '../models/database.js';

console.log('[InitDB] 开始初始化...');
initDatabase();

// 写入默认设置
const defaults: Array<[string, string, string]> = [
  ['theme', 'dark', '界面主题: dark | light | system'],
  ['language', 'zh-CN', '界面语言'],
  ['ai_temperature', '0.7', '默认温度'],
  ['ai_max_tokens', '4096', '默认最大 token'],
  ['notifications', 'true', '是否开启通知'],
];

const ts = now();
for (const [key, value, description] of defaults) {
  dbUtils.setSetting.run(key, value, description, ts);
}

console.log('[InitDB] 初始化完成');
db.close();
