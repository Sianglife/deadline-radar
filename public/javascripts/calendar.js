const monthYear = document.getElementById('monthYear');

let currentDate = new Date();


function updateMonth(){
    const today = new Date();
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    monthYear.textContent = `${year} 年 ${month + 1} 月`;
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const calendarDays = document.getElementById('calendarDays');
    calendarDays.innerHTML = "";
    for (let i = 0; i < firstDay; i++){
        const emptyDay = document.createElement("div");
        calendarDays.appendChild(emptyDay);
    }
    for (let day = 1; day <= daysInMonth; day++){
        const dayBox = document.createElement("div");
        dayBox.textContent = day;
        dayBox.tabIndex = 0;
        dayBox.setAttribute("role", "button");
        dayBox.setAttribute("aria-label", `${year}年${month + 1}月${day}日`);
        dayBox.addEventListener("click", function(){
            document.querySelectorAll(".calendar-days .selected").forEach(box => box.classList.remove("selected"));
            dayBox.classList.add("selected");
            const selectedDate = `${year}-${month + 1}-${day}`;
            alert(`選擇的日期是：${selectedDate}`);
        });
        dayBox.dataset.date = `${year}-${month + 1}-${day}`;
        dayBox.addEventListener("keydown", function(event){
            let offset = 0;

             if (event.key === "ArrowLeft") offset = -1;
             else if (event.key === "ArrowRight") offset = 1;
             else if (event.key === "ArrowUp") offset = -7;
             else if (event.key === "ArrowDown") offset = 7;
             else if (event.key === "Enter"){
                dayBox.click();
                return;
             }
             else{
                return;
             }

             event.preventDefault();

             const targetDate = new Date(year, month, day + offset);

             if(targetDate.getMonth() !== currentDate.getMonth() || targetDate.getFullYear() !== currentDate.getFullYear()){
                currentDate = new Date(targetDate.getFullYear(), targetDate.getMonth(), 1);
                updateMonth();
             }
             const targetDateText = `${targetDate.getFullYear()}-${targetDate.getMonth() + 1}-${targetDate.getDate()}`;
             document.querySelector(`[data-date="${targetDateText}"]`)?.focus();
        });
        if(
            day === today.getDate() &&
            month === today.getMonth() &&
            year === today.getFullYear()
        ){
            dayBox.classList.add("today");
        }
        calendarDays.appendChild(dayBox);
    }
    for(let i = firstDay + daysInMonth; i < 42; i++){
        const emptyDay = document.createElement("div");
        calendarDays.appendChild(emptyDay);
    }
}

document.getElementById("prevMonth").addEventListener("click", function(){
    currentDate = new Date(currentDate.getFullYear(), currentDate.getMonth()-1, 1);
    updateMonth();
});

document.getElementById("nextMonth").addEventListener("click", function(){
    currentDate = new Date(currentDate.getFullYear(), currentDate.getMonth()+1, 1);
    updateMonth();
});

updateMonth();