-- Preserve administrator edits outside the three finalized manipulation checks.
UPDATE "QuestionnaireTemplate" t
SET "items" = jsonb_set(jsonb_set(t."items", '{postSurvey,commonSections}', (
  SELECT jsonb_agg(CASE WHEN section->'items' @? '$[*] ? (@.code == "MC2-01" || @.code == "MC2-02" || @.code == "MC3-02")'
    THEN jsonb_set(section, '{items}', COALESCE((
      SELECT jsonb_agg(CASE item->>'code'
        WHEN 'MC2-02' THEN item || '{"type":"scale","min":1,"max":7,"prompt":"在正式工作段中，你感觉系统主动提醒你处理任务2的频率如何？","minLabel":"非常低","maxLabel":"非常高"}'::jsonb
        WHEN 'MC3-02' THEN item || '{"type":"single","prompt":"回想三个正式工作段开始前阅读的短文，这些短文主要讲述了哪方面的内容？","options":["研究人员如何介绍、展示和使用投资研究报告。","研究人员如何通过信息传递和相互协助完善投资判断。","研究人员如何根据市场变化调整投资策略。","没有印象或记不清。"]}'::jsonb
        ELSE item END ORDER BY i)
      FROM jsonb_array_elements(section->'items') WITH ORDINALITY AS items(item, i)
      WHERE item->>'code' IS DISTINCT FROM 'MC2-01'
    ), '[]'::jsonb)) ELSE section END ORDER BY n)
  FROM jsonb_array_elements(t."items" #> '{postSurvey,commonSections}') WITH ORDINALITY AS sections(section, n)
)), '{version}', '"three_chapter_v3_2_20261231"'), "updatedAt" = CURRENT_TIMESTAMP
WHERE t."id" = 'three-chapter-questionnaire-v3-0'
  AND jsonb_typeof(t."items" #> '{postSurvey,commonSections}') = 'array';
