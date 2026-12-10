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
        dayBox.addEventListener("click", function(){
            document.querySelectorAll(".calendar-days .selected").forEach(box => box.classList.remove("selected"));
            dayBox.classList.add("selected");
            const selectedDate = `${year}-${month + 1}-${day}`;
            alert(`選擇的日期是：${selectedDate}`);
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