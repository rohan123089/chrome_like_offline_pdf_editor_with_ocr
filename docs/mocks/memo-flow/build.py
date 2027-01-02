import base64,re
R='../../../'  # run from this folder: python3 build.py
b=lambda p:base64.b64encode(open(R+p,'rb').read()).decode()
rules=re.sub(r'^export ','',open(R+'js/memo/memoRules.js').read(),flags=re.M).replace('const URL =','const URL_RE =').replace('URL.exec','URL_RE.exec')
f=''.join(f'@font-face{{font-family:{n};src:url(data:font/woff2;base64,{b(p)}) format("woff2");font-weight:200 800}}\n' for n,p in[('Plex','fonts/ibm-plex-sans/ibm-plex-sans-variable.woff2'),('Reader','fonts/newsreader/newsreader-variable.woff2')])
s=open('page.html').read().replace('/*FONTS*/',f).replace('/*RULES*/',rules)
open('index.html','w').write(s);print(len(s))
