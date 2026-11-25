"""Generate CSV schedules: python -m human_motion.generate {mouse,scroll,typing}."""
from pathlib import Path
import argparse,json
import numpy as np
from .runtime import InteractionModels

def main():
 parser=argparse.ArgumentParser(description='Generate stochastic input schedules without controlling the computer')
 parser.add_argument('--bundle',type=Path,default=Path(__file__).resolve().parents[1]/'artifacts/usable_models')
 sub=parser.add_subparsers(dest='kind',required=True)
 for kind in ['mouse','scroll','typing']:
  p=sub.add_parser(kind); p.add_argument('--output',type=Path,required=True); p.add_argument('--seed',type=int)
  if kind=='mouse':
   p.add_argument('--start',type=float,nargs=2,required=True); p.add_argument('--end',type=float,nargs=2,required=True); p.add_argument('--screen-size',type=float,nargs=2); p.add_argument('--rate',type=float,default=120)
  elif kind=='scroll':
   p.add_argument('--amount',type=float,required=True); p.add_argument('--direction',choices=['up','down','left','right']); p.add_argument('--rate',type=float,default=120)
  else: p.add_argument('--text',required=True)
 args=parser.parse_args(); models=InteractionModels(args.bundle); args.output.parent.mkdir(parents=True,exist_ok=True)
 if args.kind=='mouse':
  schedule,meta=models.mouse(args.start,args.end,screen_size=args.screen_size,sample_rate_hz=args.rate,seed=args.seed,return_metadata=True)
  np.savetxt(args.output,schedule,delimiter=',',header='time_s,x_px,y_px',comments='',fmt='%.9f')
 elif args.kind=='scroll':
  schedule,meta=models.scroll(args.amount,direction=args.direction,sample_rate_hz=args.rate,seed=args.seed,return_metadata=True)
  np.savetxt(args.output,schedule,delimiter=',',header='time_s,position_css_px,velocity_css_px_s,acceleration_css_px_s2',comments='',fmt='%.9f')
 else:
  schedule=models.typing_schedule(args.text,seed=args.seed); schedule.to_csv(args.output,index=False); meta={'scope':'Printable ASCII transcription','first_delay_s':0.}
 args.output.with_suffix('.metadata.json').write_text(json.dumps(meta,indent=2)); print(args.output)

if __name__=='__main__': main()
