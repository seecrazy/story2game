// GDD → Markdown 导出（同构纯函数）

function esc(s) {
  return String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

const SOURCE_TYPE_LABEL = {
  novel: '小说',
  drama: '短剧',
  movie: '电影',
  anime: '动画',
  other: '原著',
};

export function gddToMarkdown(project) {
  const { gdd, script } = project;
  const lines = [];
  lines.push(`# ${gdd.title || script?.title || project.title} · 游戏设计案`);
  lines.push('');
  lines.push(`> ${gdd.logline || ''}`);
  lines.push('');
  lines.push(`- **改编来源**：《${project.title}》（${SOURCE_TYPE_LABEL[project.sourceType] || '原著'}）`);
  lines.push(`- **游戏类型**：${project.chosenType || gdd.genre || '待定'}`);
  lines.push(`- **设计工具**：戏造 story2game`);
  lines.push('');

  if (gdd.coreLoop?.length) {
    lines.push('## 一、核心循环');
    gdd.coreLoop.forEach((step, i) => lines.push(`${i + 1}. ${step}`));
    lines.push('');
  }

  if (gdd.characters?.length) {
    lines.push('## 二、角色');
    lines.push('');
    lines.push('| 角色 | 定位 | 关键属性 | 技能 |');
    lines.push('| --- | --- | --- | --- |');
    for (const c of gdd.characters) {
      const stats = Object.entries(c.stats || {})
        .map(([k, v]) => `${k} ${v}`)
        .join(' / ');
      lines.push(`| ${esc(c.name)} | ${esc(c.role)} | ${esc(stats)} | ${esc((c.skills || []).join('、'))} |`);
    }
    lines.push('');
  }

  if (gdd.chapters?.length) {
    lines.push('## 三、章节与关卡');
    gdd.chapters.forEach((ch, i) => {
      lines.push('');
      lines.push(`### 第${i + 1}章 · ${esc(ch.title)}`);
      if (ch.objective) lines.push(`**章节目标**：${esc(ch.objective)}`);
      (ch.beats || []).forEach((b) => lines.push(`- ${b}`));
    });
    lines.push('');
  }

  const eco = gdd.economy;
  if (eco?.resources?.length) {
    lines.push('## 四、数值与经济');
    lines.push('');
    lines.push('| 资源 | 获取 | 消耗 |');
    lines.push('| --- | --- | --- |');
    for (const r of eco.resources) lines.push(`| ${esc(r.name)} | ${esc(r.source)} | ${esc(r.sink)} |`);
    if (eco.progression) {
      lines.push('');
      lines.push(`**成长线**：${esc(eco.progression)}`);
    }
    lines.push('');
  }

  const art = gdd.artDirection;
  if (art && (art.keywords?.length || art.palette?.length)) {
    lines.push('## 五、美术方向');
    lines.push('');
    if (art.concept) lines.push(art.concept);
    if (art.keywords?.length) lines.push(`- **关键词**：${art.keywords.join('、')}`);
    if (art.palette?.length) lines.push(`- **色板**：${art.palette.map((p) => `\`${p.hex}\`（${p.usage}）`).join('，')}`);
    if (art.references?.length) lines.push(`- **参照**：${art.references.join('；')}`);
    lines.push('');
  }

  if (gdd.differentiators?.length) {
    lines.push('## 六、差异化卖点');
    gdd.differentiators.forEach((d, i) => lines.push(`${i + 1}. ${d}`));
    lines.push('');
  }

  if (script) {
    lines.push('## 七、可玩原型');
    const endings = script.scenes.filter((s) => s.ending);
    lines.push(`- 属性：${script.stats.map((s) => `${s.name}（${s.min}~${s.max}，初始 ${s.init}）`).join('；')}`);
    lines.push(`- 场景 ${script.scenes.length} 个，结局 ${endings.length} 个：${endings.map((e) => e.ending.title).join('、')}`);
    lines.push('');
  }

  lines.push('---');
  lines.push('*本设计案由戏造生成，可在工坊中继续迭代。*');
  return lines.join('\n');
}
