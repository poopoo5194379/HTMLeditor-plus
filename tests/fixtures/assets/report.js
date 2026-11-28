const graph = echarts.init(document.querySelector("#echart"));
graph.setOption({
  title: { text: "月度趋势" },
  tooltip: { trigger: "axis" },
  xAxis: { type: "category", data: ["四月", "五月", "六月"] },
  yAxis: { type: "value" },
  series: [{ type: "bar", name: "销量", data: [18, 24, 29] }]
});
new Chart(document.querySelector("#chartjs"), {
  type: "line",
  data: { labels: ["A", "B", "C"], datasets: [{ label: "触达", data: [5, 9, 7] }] },
  options: { responsive: true, maintainAspectRatio: false, plugins: { title: { display: true, text: "触达变化" } } }
});
Plotly.newPlot("plotly", [{ x: ["A", "B"], y: [5, 8], type: "bar" }], { title: "渠道分布" });

const cloud = echarts.init(document.querySelector("#cloud"));
cloud.setOption({ series: [{ type: "wordCloud", data: [{ name: "Alpha", value: 12 }, { name: "Beta", value: 7 }] }] });
