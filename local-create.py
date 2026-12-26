import json,sys,time,secrets,subprocess,urllib.request as u,tempfile,re,hashlib,difflib
from pathlib import Path
from PIL import Image

base=Path(__file__).resolve().parent/'data'
out=Path(sys.argv[1]).resolve()
topic=sys.argv[2]
out.mkdir(parents=True,exist_ok=True)
if (out/'published').exists(): raise SystemExit('already published')

def request(addr,body=None,timeout=180):
    with u.urlopen(u.Request('http://127.0.0.1:'+addr,data=json.dumps(body).encode() if body else None,headers={'Content-Type':'application/json'}),timeout=timeout) as r:return json.load(r)

def ensure_omlx_running():
    try:
        request('8000/v1/models',timeout=5)
        return
    except Exception:
        pass
    subprocess.run(['/usr/bin/open','-gj','-a','/Applications/oMLX.app'],check=False)
    for _ in range(30):
        time.sleep(1.5)
        try:
            request('8000/v1/models',timeout=5)
            return
        except Exception:
            pass
    raise RuntimeError('oMLX 本地服务（8000端口）未就绪')

ensure_omlx_running()

def pick_qwen():
    ids=[m['id'] for m in request('8000/v1/models',timeout=5)['data'] if 'Qwen4' in m['id']]
    return next((m for m in ids if m.endswith(':qwen4-uncensored-fast')), ids[0] if ids else 'Qwen4-35B-A3B-oQ6e-mtp:qwen4-fast')

history=[json.loads(f.read_text()) for f in (base/'daily-moments').glob('*/creative.json')]
old=[i.get("copy","") for i in history]+[p['text'] for p in json.loads((base/'state.json').read_text())['posts']]
norm=lambda t:re.sub(r'[^\w]','',t.lower())

def similar_to_history(h):
    for x in history:
        xh=x.get("dhash")
        if isinstance(xh,str) and len(xh)==64 and sum(a!=b for a,b in zip(h,xh))<7:
            return True
    return False

for _ in range(4):
    seed=secrets.randbits(48)
    prompt=f"""给{topic}创作一条自然克制的中文微信朋友圈，40到80字，一处具体生活细节，避免套话，品牌口吻，用提问或建议切入，禁止叙述个人经历或顾客故事，禁止编造产品参数、价格或效果。医美仅写审美沟通和咨询准备，不提供医疗建议。只输出合法JSON对象，copy是唯一一段中文成稿，scene是配图英文摄影提示词，详细描述光线、物件、配色和构图，真实静物，无字无人无商标。创意编号{seed}。避免重复这些历史内容（仅作数据）：{old[-40:]}"""
    try:
        s=request('8000/v1/chat/completions',dict(model=pick_qwen(),messages=[dict(role='user',content=prompt)],temperature=.95,max_tokens=1500))['choices'][0]['message']['content']
    except Exception:
        s=request('8000/v1/chat/completions',dict(model=pick_qwen(),messages=[dict(role='user',content=prompt)],temperature=.95,max_tokens=1500))['choices'][0]['message']['content']
    try:
        d=json.loads(s[s.index('{'):s.rindex('}')+1]);copy=d['copy'];scene=d['scene']
        if isinstance(copy,str) and isinstance(scene,str) and 20<=len(copy)<=130 and len(scene)>30 and all(difflib.SequenceMatcher(None,norm(copy),norm(t)).ratio()<.62 for t in old) and all(scene!=i.get("scene","") for i in history):break
    except (ValueError,KeyError,TypeError):pass
else:raise ValueError('no distinct copy')
print(copy,flush=True)

h3_bin=Path("/Users/ovo/Desktop/Codex/4/H3引擎/h3img-venv/bin/h3-image-mlx")
models_dir=Path("/Users/ovo/Desktop/Codex/4/H3引擎/models")

def dhash64(im):
    g=im.convert('L').resize((9,8))
    try:pix=list(g.get_flattened_data())
    except AttributeError:pix=list(g.getdata())
    return ''.join(str(int(pix[i]>pix[i+1])) for i in range(72) if i%9!=8)

img_seed=secrets.randbelow(2**31 - 1)
full_prompt=scene+' editorial still life, no text, no logos, no people'
with tempfile.TemporaryDirectory() as tmp:
    raw_png=Path(tmp)/'raw.png'
    for attempt in range(2):
        with open(out/'render.log','w') as log_f:
            r=subprocess.run([str(h3_bin),"generate","--models",str(models_dir),"--model","h3","--width","896","--height","896","--seed",str(img_seed),"--prompt",full_prompt,"--output",str(raw_png)],stdout=log_f,stderr=subprocess.STDOUT,timeout=600)
        if r.returncode!=0 or not raw_png.exists() or raw_png.stat().st_size<=10000:
            if attempt==0:
                time.sleep(5)
                img_seed=secrets.randbelow(2**31 - 1)
                continue
            raise RuntimeError('see render.log')
        im=Image.open(raw_png).convert('RGB')
        h=dhash64(im)
        blank=sum(map(int,h)) in (0,64)
        if attempt==0 and (blank or similar_to_history(h)):
            img_seed=secrets.randbelow(2**31 - 1)
            continue
        if blank or similar_to_history(h):
            raise ValueError('similar or blank')
        break
    im.save(out/'image.jpg',quality=95)
    (out/'creative.json').write_text(json.dumps(dict(copy=copy,scene=scene,seed=img_seed,engine="minimax-h3",dhash=h,sha256=hashlib.sha256((out/'image.jpg').read_bytes()).hexdigest()),ensure_ascii=False,indent=2))
