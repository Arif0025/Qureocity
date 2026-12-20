const lines = (value: string) => value.trim().split('\n');

export const agreementSections = [
  { id: '2', title: 'Employment Details', rules: lines(`
Employment begins with a 3-month probation period.
Performance, punctuality, attitude, teamwork, and discipline will be reviewed during probation.
Confirmation of employment will be based on satisfactory performance.
Either party may discontinue employment during probation with reasonable notice.
`) },
  { id: '3', title: 'Salary, Working Hours & Leave', rules: lines(`
Monthly salary and shift timings are recorded per employee in QureoCity.
Salary will be paid on or before the 5th of every month.
Salary is calculated based on attendance and hours worked.
Unapproved absences, repeated late arrivals, or early departures may result in salary deductions under the payroll rules.
Additional shifts or special event duties may be compensated separately at the discretion of management.
Management may modify shifts based on operational requirements.
Weekly off: Tuesday.
One paid leave per month with prior approval.
Inform management as early as possible in case of emergencies.
`) },
  { id: '4', title: 'Core Responsibilities', rules: lines(`
Supervise children at all times.
Never leave children unattended.
Ensure children use play equipment safely.
Report injuries, damaged equipment, or unsafe situations immediately.
Keep the play area neat and organized throughout the day.
Rearrange toys and activity stations before opening, between play sessions, after activities, and before closing.
Inform management or the janitor immediately about any cleanliness or maintenance issues.
Engage children through games and activities.
Create a fun, welcoming, and positive environment.
Assist during birthday parties, workshops, and special events.
`) },
  { id: '5', title: 'Workplace Standards', rules: lines(`
Represent QureoCity confidently and professionally.
Understand memberships, pricing, activities, and safety standards.
Welcome every parent and child with a smile.
Speak politely and respectfully to customers and teammates.
Follow all QureoCity rules, procedures, and management instructions.
Maintain punctuality and regular attendance.
Attend all orientation, training, and knowledge transfer sessions.
Maintain good personal hygiene and wear clean, presentable clothing or the assigned uniform.
Keep personal, family, or relationship matters outside the workplace and do not allow them to affect behaviour, customer interactions, or work performance.
Resolve personal disagreements respectfully outside the customer environment or seek management support when necessary.
Understand that QureoCity is not responsible for personal disputes unrelated to work.
`) },
  { id: '6', title: 'Mobile Phone & Customer Policy', rules: lines(`
Personal mobile phone usage during working hours should be avoided.
Mobile phones must not be used while supervising children or in front of customers, except during emergencies or with management approval.
Personal photographs or videos of children are strictly prohibited.
Always provide a positive customer experience and immediately inform management if a customer concern cannot be resolved.
`) },
  { id: '7', title: 'Staff Children at Workplace', rules: lines(`
Q Team members are encouraged to make suitable childcare arrangements before reporting to work.
In exceptional situations, employees may bring their child only with prior approval from management.
When customers are present, staff children must not use the play area or interfere with customer activities.
They should remain in a quiet, designated area until suitable arrangements can be made.
The safety and experience of QureoCity’s customers will always remain the highest priority.
`) },
  { id: '8', title: 'Confidentiality & Company Property', rules: lines(`
Employees agree to maintain confidentiality regarding customer personal information, employee information, internal operating procedures, security procedures, financial information, business strategies and future plans.
Membership plans, pricing, activities, operating hours, and officially announced offers may be shared with customers.
Employees are expected to take proper care of company property, including toys, play equipment, activity materials, uniforms, ID cards, keys, furniture, and other assets.
Any intentional damage or misuse may result in disciplinary action.
`) },
  { id: '9', title: 'Employment Termination', rules: lines(`
Employment may be terminated due to serious negligence towards child safety, theft or dishonesty, misconduct with customers or fellow employees, repeated absenteeism, failure to follow company policies, or intentional damage or misuse of company property.
Employees wishing to resign should provide 15 days’ notice, wherever possible.
`) },
  { id: '10', title: 'Employee Declaration', rules: lines(`
I confirm that I have read and understood this Q Team Member Agreement & Code of Conduct.
I agree to perform my duties sincerely, follow the policies and workplace standards of QureoCity, and proudly uphold the values of the Q Team — Safety, Cleanliness, and Fun.
`) },
];
