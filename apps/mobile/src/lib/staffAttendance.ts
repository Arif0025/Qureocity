export type AttendanceSummary = { employee_id: string; total_hours_this_month: number; actual_working_days: number; scheduled_hours_this_month: number | null; paid_leave_hours_this_month?: number; paid_leave_days_this_month?: number; working_days_this_month?: number };
type SalaryRate = { salary_type: 'monthly' | 'hourly' | null; salary_rate: number | null };

export const currentMonth = () => new Date().toLocaleDateString('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
}).slice(0, 7) + '-01';

function monthProgressRatio() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Kolkata', year:'numeric', month:'numeric', day:'numeric' }).formatToParts(new Date());
  const get = (key:string) => Number(parts.find((part)=>part.type===key)?.value);
  const year=get('year'), month=get('month'), todayDay=get('day'), daysInMonth=new Date(Date.UTC(year,month,0)).getUTCDate();
  let openDays=0, elapsedOpenDays=0;
  for(let day=1;day<=daysInMonth;day+=1){if(new Date(Date.UTC(year,month-1,day)).getUTCDay()===2)continue;openDays+=1;if(day<=todayDay)elapsedOpenDays+=1;}
  return openDays ? elapsedOpenDays/openDays : 0;
}
export function estimatedEarned(employee: SalaryRate, summary?: AttendanceSummary, monthStart = currentMonth()) {
  if(!summary||employee.salary_rate==null||!employee.salary_type)return null;
  const rate=Number(employee.salary_rate); if(!Number.isFinite(rate)||rate<0)return null;
  const actual=Number(summary.total_hours_this_month||0)+Number(summary.paid_leave_hours_this_month||0);
  if(employee.salary_type==='hourly')return rate*actual;
  const scheduled=Number(summary.scheduled_hours_this_month||0), progress=monthStart===currentMonth()?monthProgressRatio():1;
  if(scheduled>0)return rate*progress*Math.min(1,Math.max(0,actual/scheduled));
  const totalDays=Number(summary.working_days_this_month||0), credited=Number(summary.actual_working_days||0)+Number(summary.paid_leave_days_this_month||0);
  return rate*progress*(totalDays>0?Math.min(1,credited/totalDays):0);
}
