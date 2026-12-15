import json
from app.agent.context_compaction import compact_prompt, transcript_excerpt
from app.agent.tools import REGISTRY










def test_transcript_focus_is_near_current_time_and_overview_samples_multiple_parts():
    full='\n'.join(f'- `{n//60:02d}:{n%60:02d}` Nội dung quan trọng tại giây {n}. '+('chi tiết '*15) for n in range(0,3600,10))
    page,offset,truncated,scope=transcript_excerpt(full,seconds=1347)
    assert '22:20' in page or '22:30' in page
    assert len(page)<=5000 and offset>0 and truncated and scope=='current_video_window'
    overview,offset,truncated,scope=transcript_excerpt(full,overview=True)
    assert len(overview)<=5000 and 'Trích đoạn 6/6' in overview and scope=='representative_excerpts'
    assert transcript_excerpt('short source')[2:] == (False,'complete')
